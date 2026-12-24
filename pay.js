/* ==========================================================================
   litian · 微信收款码支付页
   --------------------------------------------------------------------------
   流程：购物车点击「去支付」→ 本页显示收款码 → 用户付款后点击「我已完成付款」
   → 弹出领取提示，引导联系客服 QQ 领取密钥。

   重要：个人微信收款码没有支付回调，本页只记录访客自己点击的“已付款”标记，
   无法确认款项是否真实到账。实际发卡前必须由客服人工核验收款。
   ========================================================================== */
(() => {
  'use strict';

  const CONFIG = window.LITIAN_CONFIG;
  if (!CONFIG) throw new Error('litian: 缺少 config.js 配置。');

  const PRODUCT = CONFIG.product;
  const PLANS = PRODUCT.plans;
  const PLAN_MAP = new Map(PLANS.map((plan) => [plan.id, plan]));
  const MAX_QTY = Math.max(1, Number(PRODUCT.maxQtyPerPlan) || 99);
  const PAYMENT = CONFIG.payment;
  const STORAGE_KEYS = CONFIG.storage;

  const $ = (selector, root = document) => root.querySelector(selector);
  const $$ = (selector, root = document) => Array.from(root.querySelectorAll(selector));
  const roundMoney = (value) => Math.round((value + Number.EPSILON) * 100) / 100;
  const formatMoney = (value) => `¥${roundMoney(Number(value) || 0).toFixed(2)}`;
  const escapeHTML = (value) =>
    String(value).replace(/[&<>"']/g, (character) => ({
      '&': '&amp;',
      '<': '&lt;',
      '>': '&gt;',
      '"': '&quot;',
      "'": '&#39;',
    }[character]));
  const clampQty = (value) => {
    const quantity = Math.floor(Number(value));
    if (!Number.isFinite(quantity)) return 0;
    return Math.max(0, Math.min(MAX_QTY, quantity));
  };

  function readStorage(key) {
    try {
      return window.localStorage.getItem(key);
    } catch (error) {
      return null;
    }
  }

  function writeStorage(key, value) {
    try {
      window.localStorage.setItem(key, String(value));
    } catch (error) {
      /* 无存储权限时，本页仍可显示，订单只是不会被持久化。 */
    }
  }

  const dom = {
    html: document.documentElement,
    body: document.body,
    themeToggle: $('#theme-toggle'),
    themeColorMeta: $('meta[name="theme-color"]'),

    layout: $('#pay-layout'),
    empty: $('#pay-empty'),
    qrImage: $('#payment-qr'),
    qrAmount: $('#qr-amount'),
    payTotalQty: $('#pay-total-qty'),
    payItems: $('#pay-items'),
    orderId: $('#order-id'),
    payTotal: $('#pay-total'),
    status: $('#pay-status'),
    statusText: $('#pay-status-text'),
    paidButton: $('#paid-button'),
    paidLabel: $('#paid-label'),
    paidHint: $('#paid-hint'),
    paidHintText: $('#paid-hint-text'),

    scrim: $('#scrim'),
    claimLayer: $('#claim-layer'),
    claimModal: $('.claim-modal', $('#claim-layer')),
    claimClose: $('#claim-close'),
    claimDone: $('#claim-done'),
    claimTitle: $('#claim-title'),
    claimContact: $('#claim-contact'),
    claimOrderId: $('#claim-order-id'),
    claimProduct: $('#claim-product'),
    claimTotal: $('#claim-total'),
    copyButton: $('#copy-qq'),
    copyLabel: $('#copy-label'),

    toast: $('#toast'),
    toastText: $('#toast-text'),
    toastClose: $('#toast-close'),
  };

  const state = {
    theme: 'light',
    order: null,
    modalOpen: false,
    lastFocus: null,
    toastTimer: null,
    copyResetTimer: null,
  };

  /* ------------------------------------------------------------------------
     Theme
     ------------------------------------------------------------------------ */
  function setTheme(theme, { persist = false } = {}) {
    state.theme = theme === 'dark' ? 'dark' : 'light';
    const isDark = state.theme === 'dark';
    dom.html.dataset.theme = state.theme;

    const label = isDark ? '切换到浅色模式' : '切换到深色模式';
    dom.themeToggle.setAttribute('aria-label', label);
    dom.themeToggle.setAttribute('title', label);
    dom.themeToggle.setAttribute('aria-pressed', String(isDark));

    if (dom.themeColorMeta) {
      dom.themeColorMeta.setAttribute('content', isDark ? '#0D0F0D' : '#F2F2EF');
    }

    if (persist) writeStorage(STORAGE_KEYS.theme, state.theme);
  }

  /* ------------------------------------------------------------------------
     Payment content from config
     ------------------------------------------------------------------------ */
  function hydratePaymentConfig() {
    if (dom.qrImage) {
      dom.qrImage.src = PAYMENT.qrImage;
      dom.qrImage.alt = PAYMENT.qrAlt;
    }

    $$('[data-contact]').forEach((element) => {
      element.textContent = PAYMENT.contact;
    });
    if (dom.claimContact) dom.claimContact.textContent = PAYMENT.contact;

    // 保留配置里的原句，只把 QQ 号码单独强调显示。
    const message = PAYMENT.successMessage || `请联系qq${PAYMENT.contact}拿到你的密钥`;
    const contact = String(PAYMENT.contact || '');
    const index = contact ? message.indexOf(contact) : -1;
    if (index >= 0) {
      const number = document.createElement('span');
      number.className = 'claim-qq-inline';
      number.id = 'claim-title-contact';
      number.textContent = contact;
      dom.claimTitle.replaceChildren(
        document.createTextNode(message.slice(0, index)),
        number,
        document.createTextNode(message.slice(index + contact.length))
      );
    } else {
      dom.claimTitle.textContent = message;
    }
  }

  /* ------------------------------------------------------------------------
     Pending order
     ------------------------------------------------------------------------ */
  function sanitizeOrder(raw) {
    if (!raw || typeof raw !== 'object') return null;
    if (raw.productId !== PRODUCT.id) return null;
    if (typeof raw.id !== 'string' || !/^LT-\d{8}-\d{4}$/.test(raw.id)) return null;

    if (!Array.isArray(raw.items) || raw.items.length === 0) return null;

    // 合并同套餐行，并按 config.js 的当前价格重新计算，避免直接信任本地存储的金额。
    const merged = new Map();
    raw.items.forEach((item) => {
      if (!item || typeof item !== 'object') return;
      const plan = PLAN_MAP.get(item.planId);
      if (!plan) return;
      const quantity = clampQty(item.qty);
      if (quantity <= 0) return;
      merged.set(plan.id, (merged.get(plan.id) || 0) + quantity);
    });

    const items = PLANS.filter((plan) => merged.has(plan.id)).map((plan) => {
      const qty = Math.min(MAX_QTY, merged.get(plan.id));
      return {
        planId: plan.id,
        planName: plan.name,
        en: plan.en || '',
        unitPrice: plan.price,
        qty,
        subtotal: roundMoney(plan.price * qty),
      };
    });
    if (items.length === 0) return null;

    const totalQty = items.reduce((total, item) => total + item.qty, 0);
    const total = roundMoney(items.reduce((sum, item) => sum + item.subtotal, 0));

    const reported = raw.status === 'buyer_reported_paid';
    return {
      id: raw.id,
      productId: PRODUCT.id,
      productName: PRODUCT.name,
      alias: PRODUCT.alias || '',
      category: PRODUCT.category,
      items,
      totalQty,
      total,
      createdAt: typeof raw.createdAt === 'string' ? raw.createdAt : new Date().toISOString(),
      status: reported ? 'buyer_reported_paid' : 'awaiting_payment',
      reportedAt: reported && typeof raw.reportedAt === 'string' ? raw.reportedAt : null,
    };
  }

  function loadOrder() {
    const raw = readStorage(STORAGE_KEYS.order);
    if (!raw) return null;
    try {
      return sanitizeOrder(JSON.parse(raw));
    } catch (error) {
      return null;
    }
  }

  function saveOrder(order) {
    writeStorage(STORAGE_KEYS.order, JSON.stringify(order));
  }

  function payItemTemplate(item) {
    return `
      <div class="pay-item" data-plan="${escapeHTML(item.planId)}">
        <span class="pay-item-plan">${escapeHTML(item.planName)}</span>
        <span class="pay-item-unit">${formatMoney(item.unitPrice)} × ${item.qty}</span>
        <strong class="pay-item-total">${formatMoney(item.subtotal)}</strong>
      </div>`;
  }

  function summarizeForClaim(order) {
    if (order.items.length === 1) {
      const item = order.items[0];
      return `${order.productName} · ${item.planName} × ${item.qty}`;
    }
    return `${order.productName} · ${order.items.length} 项 / ${order.totalQty} 件`;
  }

  function renderOrder(order) {
    const total = formatMoney(order.total);
    const reported = order.status === 'buyer_reported_paid';

    dom.layout.hidden = false;
    dom.empty.hidden = true;

    dom.qrAmount.textContent = total;
    dom.payTotal.textContent = total;
    dom.payTotalQty.textContent = String(order.totalQty);
    dom.payItems.innerHTML = order.items.map((item) => payItemTemplate(item)).join('');
    dom.orderId.textContent = order.id;

    dom.status.classList.toggle('is-reported', reported);
    dom.statusText.textContent = reported ? '已标记付款' : '待支付';

    dom.paidButton.classList.toggle('is-reported', reported);
    dom.paidLabel.textContent = reported ? '再次查看领取提示' : '我已完成付款';
    dom.paidHintText.textContent = reported
      ? `已标记付款，请尽快联系客服 QQ ${PAYMENT.contact} 领取密钥。`
      : '付款完成后点击，下一步会提示领取密钥';

    dom.claimOrderId.textContent = order.id;
    dom.claimProduct.textContent = summarizeForClaim(order);
    dom.claimTotal.textContent = total;

    document.title = reported ? `已标记付款 · 联系客服领取密钥 · litian` : `扫码支付 ${total} · litian`;
  }

  function showEmptyState() {
    dom.layout.hidden = true;
    dom.empty.hidden = false;
    document.title = '暂无待支付订单 · litian';
  }

  /* ------------------------------------------------------------------------
     Toast
     ------------------------------------------------------------------------ */
  function hideToast() {
    if (state.toastTimer) {
      window.clearTimeout(state.toastTimer);
      state.toastTimer = null;
    }
    dom.toast.classList.remove('is-visible');
  }

  function showToast(message, duration = 3200) {
    if (state.toastTimer) {
      window.clearTimeout(state.toastTimer);
      state.toastTimer = null;
    }
    dom.toastText.textContent = message;
    dom.toast.classList.add('is-visible');
    if (duration > 0) {
      state.toastTimer = window.setTimeout(() => {
        dom.toast.classList.remove('is-visible');
        state.toastTimer = null;
      }, duration);
    }
  }

  /* ------------------------------------------------------------------------
     Claim prompt
     ------------------------------------------------------------------------ */
  function lockPageScroll() {
    const scrollbarWidth = window.innerWidth - dom.html.clientWidth;
    if (scrollbarWidth > 0) {
      const currentPadding = Number.parseFloat(window.getComputedStyle(dom.body).paddingRight) || 0;
      dom.body.style.paddingRight = `${currentPadding + scrollbarWidth}px`;
    }
    dom.body.classList.add('is-locked');
  }

  function unlockPageScroll() {
    dom.body.classList.remove('is-locked');
    dom.body.style.paddingRight = '';
  }

  function resetCopyButton() {
    if (state.copyResetTimer) {
      window.clearTimeout(state.copyResetTimer);
      state.copyResetTimer = null;
    }
    if (dom.copyButton) dom.copyButton.classList.remove('is-copied');
    if (dom.copyLabel) dom.copyLabel.textContent = '复制 QQ 号';
  }

  function openClaimPrompt(trigger) {
    if (!state.order) return;

    state.lastFocus = trigger || dom.paidButton;
    state.modalOpen = true;

    dom.claimOrderId.textContent = state.order.id;
    dom.claimProduct.textContent = summarizeForClaim(state.order);
    dom.claimTotal.textContent = formatMoney(state.order.total);

    dom.claimLayer.removeAttribute('inert');
    dom.claimLayer.setAttribute('aria-hidden', 'false');
    dom.claimLayer.classList.add('is-open');
    dom.scrim.classList.add('is-open');
    lockPageScroll();

    window.requestAnimationFrame(() => {
      if (state.modalOpen && dom.copyButton) dom.copyButton.focus({ preventScroll: true });
    });
  }

  function closeClaimPrompt({ restoreFocus = true } = {}) {
    if (!state.modalOpen) return;
    state.modalOpen = false;

    dom.claimLayer.classList.remove('is-open');
    dom.claimLayer.setAttribute('aria-hidden', 'true');
    dom.claimLayer.setAttribute('inert', '');
    dom.scrim.classList.remove('is-open');
    unlockPageScroll();
    resetCopyButton();

    if (restoreFocus) {
      const previous = state.lastFocus || dom.paidButton;
      state.lastFocus = null;
      window.requestAnimationFrame(() => {
        if (previous && typeof previous.focus === 'function') previous.focus({ preventScroll: true });
      });
    }
  }

  function getFocusableWithin(root) {
    return $$('a[href], button:not([disabled]), input:not([disabled]), [tabindex]:not([tabindex="-1"])', root).filter(
      (element) => !element.closest('[hidden]') && element.getClientRects().length > 0
    );
  }

  /* ------------------------------------------------------------------------
     Buyer confirmation → prompt → manual key collection
     ------------------------------------------------------------------------ */
  function reportPayment() {
    const order = state.order;
    if (!order) return;

    if (order.status !== 'buyer_reported_paid') {
      order.status = 'buyer_reported_paid';
      order.reportedAt = new Date().toISOString();
      state.order = order;
      saveOrder(order);

      // 访客已自行标记付款。购物车清空，待客服在 QQ 上人工核验后发放密钥。
      writeStorage(STORAGE_KEYS.cart, 0);
      renderOrder(order);
    }

    openClaimPrompt(dom.paidButton);
  }

  async function copyText(text) {
    let copied = false;

    try {
      if (navigator.clipboard && typeof navigator.clipboard.writeText === 'function') {
        await navigator.clipboard.writeText(text);
        copied = true;
      }
    } catch (error) {
      copied = false;
    }

    if (!copied) {
      try {
        const helper = document.createElement('textarea');
        helper.value = text;
        helper.setAttribute('readonly', '');
        helper.style.position = 'fixed';
        helper.style.top = '-1000px';
        helper.style.opacity = '0';
        document.body.appendChild(helper);
        helper.select();
        helper.setSelectionRange(0, text.length);
        copied = document.execCommand('copy');
        helper.remove();
      } catch (error) {
        copied = false;
      }
    }

    return copied;
  }

  async function handleCopyContact() {
    const contact = PAYMENT.contact;
    const copied = await copyText(contact);

    if (copied) {
      resetCopyButton();
      dom.copyButton.classList.add('is-copied');
      dom.copyLabel.textContent = '已复制';
      showToast(`QQ 号已复制：${contact}`, 2800);
      state.copyResetTimer = window.setTimeout(() => {
        resetCopyButton();
      }, 2400);
    } else {
      showToast(`复制失败，请手动复制客服 QQ：${contact}`, 4200);
    }
  }

  /* ------------------------------------------------------------------------
     Events
     ------------------------------------------------------------------------ */
  function bindEvents() {
    dom.themeToggle.addEventListener('click', () => {
      setTheme(state.theme === 'dark' ? 'light' : 'dark', { persist: true });
    });

    dom.paidButton.addEventListener('click', reportPayment);
    dom.copyButton.addEventListener('click', handleCopyContact);
    dom.toastClose.addEventListener('click', hideToast);

    // Only dismiss via close controls while the prompt is actually open.
    [dom.claimClose, dom.claimDone].forEach((button) => {
      button.addEventListener('click', () => closeClaimPrompt());
    });
    dom.scrim.addEventListener('click', () => closeClaimPrompt());

    document.addEventListener('keydown', (event) => {
      if (!state.modalOpen) return;

      if (event.key === 'Escape') {
        event.preventDefault();
        closeClaimPrompt();
        return;
      }

      if (event.key !== 'Tab') return;

      const focusable = getFocusableWithin(dom.claimModal);
      if (!focusable.length) {
        event.preventDefault();
        dom.claimModal.focus({ preventScroll: true });
        return;
      }

      const first = focusable[0];
      const last = focusable[focusable.length - 1];
      const active = document.activeElement;
      const activeIsInside = dom.claimModal.contains(active);

      if (event.shiftKey) {
        if (!activeIsInside || active === first) {
          event.preventDefault();
          last.focus({ preventScroll: true });
        }
      } else if (!activeIsInside || active === last) {
        event.preventDefault();
        first.focus({ preventScroll: true });
      }
    });
  }

  function init() {
    setTheme(readStorage(STORAGE_KEYS.theme) === 'dark' ? 'dark' : 'light');
    hydratePaymentConfig();
    bindEvents();

    state.order = loadOrder();
    if (state.order) {
      renderOrder(state.order);
    } else {
      showEmptyState();
    }
  }

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', init, { once: true });
  } else {
    init();
  }
})();
