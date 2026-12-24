/* ==========================================================================
   litian · FiveM Store
   Storefront interactions: plan picker → cart → order hand-off to pay.html.
   ========================================================================== */
(() => {
  'use strict';

  const CONFIG = window.LITIAN_CONFIG;
  if (!CONFIG) throw new Error('litian: 缺少 config.js 配置。');

  const PRODUCT = CONFIG.product;
  const PLANS = PRODUCT.plans;
  const MAX_QTY = Math.max(1, Number(PRODUCT.maxQtyPerPlan) || 99);
  const PLAN_MAP = new Map(PLANS.map((plan) => [plan.id, plan]));
  const STORAGE_KEYS = CONFIG.storage;
  const PRODUCT_ICON = 'assets/susano-icon.jpg';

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
      /* Private mode or blocked storage: the UI still works in memory. */
    }
  }

  const dom = {
    html: document.documentElement,
    themeToggle: $('#theme-toggle'),
    themeColorMeta: $('meta[name="theme-color"]'),
    body: document.body,

    categoryCard: $('[data-category-card]'),
    row: $('#product-row'),
    planPicker: $('#plan-picker'),
    priceCell: $('.price-cell'),
    priceMajor: $('#price-major'),
    priceMinor: $('#price-minor'),
    stockCell: $('.stock-cell'),
    stockValue: $('#stock-value'),
    badgeAuto: $('.badge-auto'),
    addToCart: $('#add-to-cart'),
    buyLabel: $('#buy-label'),

    cartOpen: $('#cart-open'),
    cartPillCount: $('#cart-count'),
    drawer: $('#cart-drawer'),
    cartView: $('#cart-view'),
    checkoutView: $('#checkout-view'),
    drawerCount: $('#drawer-count'),
    cartEmpty: $('#cart-empty'),
    cartFilled: $('#cart-filled'),
    cartFooter: $('#cart-footer'),
    cartItems: $('#cart-items'),
    cartSubtotal: $('#cart-subtotal'),
    cartCheckoutTotal: $('#cart-checkout-total'),
    checkoutBtn: $('#checkout-btn'),
    backToCart: $('#back-to-cart'),
    goPay: $('#go-pay'),
    payTotal: $('#pay-total'),
    orderLineCount: $('#order-line-count'),
    checkoutItems: $('#checkout-items'),
    checkoutSubtotal: $('#checkout-subtotal'),
    checkoutTotal: $('#checkout-total'),

    scrim: $('#scrim'),
    ordersLayer: $('#orders-layer'),
    guideLayer: $('#guide-layer'),
    orderForm: $('#order-form'),
    orderInput: $('#order-input'),
    inputShell: $('#input-shell'),
    orderError: $('#order-error'),
    orderResult: $('#order-result'),

    toast: $('#toast'),
    toastText: $('#toast-text'),
    toastClose: $('#toast-close'),
  };

  const state = {
    theme: 'light',
    cart: {},
    selectedPlanId: PLANS[0].id,
    overlay: null,
    checkout: false,
    lastFocus: null,
    toastTimer: null,
    welcomeTimer: null,
    highlightTimer: null,
  };

  /* ------------------------------------------------------------------------
     Theme & contact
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

  function hydrateContact() {
    if (!CONFIG.payment) return;
    $$('[data-contact]').forEach((element) => {
      element.textContent = CONFIG.payment.contact;
    });
  }

  /* ------------------------------------------------------------------------
     Plans
     ------------------------------------------------------------------------ */
  function getPlan(planId) {
    return PLAN_MAP.get(planId) || null;
  }

  function selectedPlan() {
    return getPlan(state.selectedPlanId) || PLANS[0];
  }

  function createEmptyCart() {
    const cart = {};
    PLANS.forEach((plan) => {
      cart[plan.id] = 0;
    });
    return cart;
  }

  function clampPlanQty(value) {
    const quantity = Math.floor(Number(value));
    if (!Number.isFinite(quantity)) return 0;
    return Math.max(0, Math.min(MAX_QTY, quantity));
  }

  function sanitizeCart(raw) {
    const cart = createEmptyCart();
    if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return cart;
    PLANS.forEach((plan) => {
      cart[plan.id] = clampPlanQty(raw[plan.id]);
    });
    return cart;
  }

  function loadCart() {
    const raw = readStorage(STORAGE_KEYS.cart);
    if (!raw) return createEmptyCart();
    try {
      return sanitizeCart(JSON.parse(raw));
    } catch (error) {
      return createEmptyCart();
    }
  }

  function saveCart() {
    writeStorage(STORAGE_KEYS.cart, JSON.stringify(state.cart));
  }

  function getCartLines() {
    return PLANS.map((plan) => ({ plan, qty: state.cart[plan.id] || 0 })).filter((line) => line.qty > 0);
  }

  function getTotalQty() {
    return PLANS.reduce((total, plan) => total + (state.cart[plan.id] || 0), 0);
  }

  function getSubtotal() {
    return roundMoney(
      PLANS.reduce((total, plan) => total + (state.cart[plan.id] || 0) * plan.price, 0)
    );
  }

  function renderPlanOptions() {
    const fragment = document.createDocumentFragment();

    PLANS.forEach((plan) => {
      const isSelected = plan.id === state.selectedPlanId;
      const button = document.createElement('button');
      button.type = 'button';
      button.className = 'plan-option';
      button.classList.toggle('is-selected', isSelected);
      button.dataset.plan = plan.id;
      button.setAttribute('role', 'radio');
      button.setAttribute('aria-checked', String(isSelected));
      button.setAttribute('aria-label', `${plan.name}，${formatMoney(plan.price)}`);
      button.tabIndex = isSelected ? 0 : -1;

      const radio = document.createElement('span');
      radio.className = 'plan-radio';
      radio.setAttribute('aria-hidden', 'true');
      radio.innerHTML = '<svg class="icon" aria-hidden="true"><use href="#i-check"/></svg>';

      const copy = document.createElement('span');
      copy.className = 'plan-option-copy';
      const name = document.createElement('span');
      name.className = 'plan-option-name';
      name.textContent = plan.name;
      const english = document.createElement('span');
      english.className = 'plan-option-en';
      english.textContent = plan.en || '';
      copy.append(name, english);

      const price = document.createElement('span');
      price.className = 'plan-option-price';
      const symbol = document.createElement('small');
      symbol.setAttribute('aria-hidden', 'true');
      symbol.textContent = '¥';
      const amount = document.createElement('span');
      amount.textContent = Number(plan.price).toLocaleString('en-US', { maximumFractionDigits: 2 });
      price.append(symbol, amount);

      button.append(radio, copy, price);
      fragment.appendChild(button);
    });

    dom.planPicker.replaceChildren(fragment);
  }

  function renderSelectedPlan() {
    const plan = selectedPlan();
    if (!plan) return;

    const [major, minor] = Number(plan.price).toFixed(2).split('.');
    dom.priceMajor.textContent = Number(major).toLocaleString('en-US');
    dom.priceMinor.textContent = `.${minor}`;
    dom.priceCell.setAttribute('aria-label', `${plan.name}价格 ${Number(plan.price).toFixed(2)} 元`);
    dom.stockValue.textContent = '有货';
    dom.stockCell.setAttribute('aria-label', `${plan.name}有货，人工发卡`);
    dom.addToCart.disabled = false;
    dom.addToCart.setAttribute('aria-label', `将 ${PRODUCT.name} ${plan.name}加入购物车`);
    dom.buyLabel.textContent = '购买';

    if (dom.badgeAuto && dom.badgeAuto.lastChild && dom.badgeAuto.lastChild.nodeType === Node.TEXT_NODE) {
      dom.badgeAuto.lastChild.nodeValue = '人工发卡';
    }
  }

  function selectPlan(planId, { focus = false } = {}) {
    if (!getPlan(planId) || planId === state.selectedPlanId && dom.planPicker.childElementCount) {
      if (focus) {
        const current = $(`.plan-option[data-plan="${planId}"]`, dom.planPicker);
        if (current) current.focus({ preventScroll: true });
      }
      return;
    }

    state.selectedPlanId = planId;
    renderPlanOptions();
    renderSelectedPlan();

    if (focus) {
      const target = $(`.plan-option[data-plan="${planId}"]`, dom.planPicker);
      if (target) target.focus({ preventScroll: true });
    }
  }

  /* ------------------------------------------------------------------------
     Cart
     ------------------------------------------------------------------------ */
  function bumpCartCount() {
    dom.cartPillCount.classList.remove('bump');
    // Force a reflow so the animation can be replayed on rapid clicks.
    void dom.cartPillCount.offsetWidth;
    dom.cartPillCount.classList.add('bump');
  }

  function cartLineTemplate(plan, quantity) {
    const unitPrice = formatMoney(plan.price);
    const name = escapeHTML(plan.name);
    const productName = escapeHTML(PRODUCT.name);
    const plusDisabled = quantity >= MAX_QTY ? ' disabled' : '';
    const minusLabel = quantity === 1 ? `减少 ${productName} ${name} 数量（移出购物车）` : `减少 ${productName} ${name} 数量`;

    return `
      <div class="cart-line" data-plan="${escapeHTML(plan.id)}">
        <div class="cart-item">
          <div class="cart-thumb">
            <img src="${PRODUCT_ICON}" width="80" height="80" alt="">
          </div>
          <div class="cart-item-info">
            <span class="cart-item-cat">${escapeHTML(PRODUCT.category)}</span>
            <h3>${productName} <span class="cart-plan-name">${name}</span></h3>
            <p>数字商品 · 人工发卡</p>
            <strong class="cart-item-price">${unitPrice}</strong>
          </div>
          <button class="remove-btn" type="button" data-cart-action="remove" data-plan="${escapeHTML(plan.id)}" aria-label="从购物车移除 ${productName} ${name}" title="移除商品">
            <svg class="icon" aria-hidden="true"><use href="#i-trash"/></svg>
          </button>
        </div>
        <div class="cart-qty-row">
          <div>
            <span class="qty-label">购买数量</span>
            <small class="qty-hint">每单最多 ${MAX_QTY} 件</small>
          </div>
          <div class="qty-stepper" role="group" aria-label="选择 ${productName} ${name} 购买数量">
            <button type="button" data-cart-action="minus" data-plan="${escapeHTML(plan.id)}" aria-label="${minusLabel}">
              <svg class="icon" viewBox="0 0 24 24" aria-hidden="true"><path d="M5 12h14"/></svg>
            </button>
            <span data-qty-value aria-live="polite">${quantity}</span>
            <button type="button" data-cart-action="plus" data-plan="${escapeHTML(plan.id)}" aria-label="增加 ${productName} ${name} 数量"${plusDisabled}>
              <svg class="icon" viewBox="0 0 24 24" aria-hidden="true"><path d="M12 5v14M5 12h14"/></svg>
            </button>
          </div>
        </div>
      </div>`;
  }

  function checkoutItemTemplate(plan, quantity) {
    const productName = escapeHTML(PRODUCT.name);
    const name = escapeHTML(plan.name);
    return `
      <div class="order-product" data-plan="${escapeHTML(plan.id)}">
        <div class="order-thumb">
          <img src="${PRODUCT_ICON}" width="56" height="56" alt="">
        </div>
        <div class="order-product-copy">
          <strong>${productName} <span class="order-plan-name">${name}</span></strong>
          <small>${escapeHTML(PRODUCT.category)} · ${formatMoney(plan.price)} × ${quantity}</small>
        </div>
        <strong class="order-line-total">${formatMoney(plan.price * quantity)}</strong>
      </div>`;
  }

  function renderCheckout(lines, totalQty, subtotal) {
    dom.orderLineCount.textContent = `共 ${totalQty} 件`;
    dom.checkoutItems.innerHTML = lines.map(({ plan, qty }) => checkoutItemTemplate(plan, qty)).join('');
    dom.checkoutSubtotal.textContent = subtotal;
    dom.checkoutTotal.textContent = subtotal;
    dom.payTotal.textContent = subtotal;
  }

  function renderCart({ bump = false } = {}) {
    const lines = getCartLines();
    const totalQuantity = getTotalQty();
    const hasItems = totalQuantity > 0;
    const subtotal = formatMoney(getSubtotal());

    dom.cartPillCount.textContent = String(totalQuantity);
    dom.cartOpen.classList.toggle('has-items', hasItems);
    dom.cartOpen.setAttribute(
      'aria-label',
      hasItems ? `打开购物车，当前 ${totalQuantity} 件商品` : '打开购物车，购物车为空'
    );
    dom.drawerCount.textContent = String(totalQuantity);

    dom.cartEmpty.hidden = hasItems;
    dom.cartFilled.hidden = !hasItems;
    dom.cartFooter.hidden = !hasItems;

    if (hasItems) {
      dom.cartItems.innerHTML = lines.map(({ plan, qty }) => cartLineTemplate(plan, qty)).join('');
      dom.cartSubtotal.textContent = subtotal;
      dom.cartCheckoutTotal.textContent = subtotal;
      renderCheckout(lines, totalQuantity, subtotal);
    } else {
      dom.cartItems.replaceChildren();
      dom.checkoutItems.replaceChildren();
    }

    if (bump) bumpCartCount();
  }

  function updatePlanQty(planId, nextQty, { bump = true } = {}) {
    const plan = getPlan(planId);
    if (!plan) return false;

    const requested = Math.floor(Number(nextQty));
    if (!Number.isFinite(requested)) return false;

    if (requested > MAX_QTY) {
      showToast(`${plan.name}每单最多购买 ${MAX_QTY} 件，已达可购上限。`);
      return false;
    }

    state.cart[planId] = Math.max(0, Math.min(MAX_QTY, requested));
    saveCart();
    renderCart({ bump });
    return true;
  }

  function setCheckoutView(showCheckout) {
    const shouldShow = Boolean(showCheckout) && getTotalQty() > 0;
    state.checkout = shouldShow;
    dom.cartView.hidden = shouldShow;
    dom.checkoutView.hidden = !shouldShow;
    if (shouldShow) renderCart();
  }

  function focusEmptyCartAction() {
    const moveFocus = () => {
      if (getTotalQty() !== 0 || state.overlay !== 'cart' || state.checkout) return;
      const target = $('.btn-dark', dom.cartEmpty);
      if (target) target.focus({ preventScroll: true });
    };

    // Move focus immediately, then repeat after the browser has processed the
    // hidden ancestor of the control that was just removed.
    moveFocus();
    window.setTimeout(moveFocus, 0);
    window.requestAnimationFrame(moveFocus);
  }

  function focusCartControl(planId, preferredActions) {
    window.requestAnimationFrame(() => {
      if (state.checkout || getTotalQty() === 0) return;
      const buttons = $$('button[data-cart-action]', dom.cartItems);

      for (const action of preferredActions) {
        const target = buttons.find(
          (button) => button.dataset.plan === planId && button.dataset.cartAction === action && !button.disabled
        );
        if (target) {
          target.focus({ preventScroll: true });
          return;
        }
      }

      const fallback = buttons.find((button) => !button.disabled);
      if (fallback) fallback.focus({ preventScroll: true });
    });
  }

  /* ------------------------------------------------------------------------
     Checkout hand-off
     ------------------------------------------------------------------------ */
  function createOrderId(date = new Date()) {
    const year = date.getFullYear();
    const month = String(date.getMonth() + 1).padStart(2, '0');
    const day = String(date.getDate()).padStart(2, '0');
    const random = new Uint32Array(1);
    if (window.crypto && typeof window.crypto.getRandomValues === 'function') {
      window.crypto.getRandomValues(random);
    } else {
      random[0] = Math.floor(Math.random() * 0xffffffff);
    }
    const suffix = String(random[0] % 10000).padStart(4, '0');
    return `LT-${year}${month}${day}-${suffix}`;
  }

  function goToPayment() {
    const lines = getCartLines();
    if (lines.length === 0) return;

    const items = lines.map(({ plan, qty }) => ({
      planId: plan.id,
      planName: plan.name,
      unitPrice: plan.price,
      qty,
      subtotal: roundMoney(plan.price * qty),
    }));

    const order = {
      id: createOrderId(),
      productId: PRODUCT.id,
      productName: PRODUCT.name,
      alias: PRODUCT.alias || '',
      category: PRODUCT.category,
      items,
      totalQty: items.reduce((total, item) => total + item.qty, 0),
      total: getSubtotal(),
      createdAt: new Date().toISOString(),
      status: 'awaiting_payment',
    };

    writeStorage(STORAGE_KEYS.order, JSON.stringify(order));
    window.location.href = 'pay.html';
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

  function showToast(message, duration = 3600) {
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
     Overlays: cart drawer, order lookup modal, guide modal
     ------------------------------------------------------------------------ */
  const OVERLAYS = {
    cart: {
      element: dom.drawer,
      root: () => dom.drawer,
      initialFocus: () => {
        const visibleView = dom.checkout ? dom.checkoutView : dom.cartView;
        return $('.close-btn', visibleView);
      },
    },
    orders: {
      element: dom.ordersLayer,
      root: () => $('.modal', dom.ordersLayer),
      initialFocus: () => dom.orderInput,
    },
    guide: {
      element: dom.guideLayer,
      root: () => $('.modal', dom.guideLayer),
      initialFocus: () => $('.close-btn', dom.guideLayer),
    },
  };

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

  function resetOrderForm() {
    dom.orderForm.reset();
    dom.orderResult.hidden = true;
    setOrderError('');
  }

  function openOverlay(name, trigger) {
    const entry = OVERLAYS[name];
    if (!entry) return;

    if (state.overlay) closeOverlay({ restoreFocus: false });
    hideToast();

    state.lastFocus = trigger instanceof HTMLElement ? trigger : document.activeElement;

    if (name === 'cart') setCheckoutView(false);
    if (name === 'orders') resetOrderForm();

    state.overlay = name;
    entry.element.removeAttribute('inert');
    entry.element.setAttribute('aria-hidden', 'false');
    entry.element.classList.add('is-open');
    dom.scrim.classList.add('is-open');
    lockPageScroll();

    window.requestAnimationFrame(() => {
      const target = entry.initialFocus();
      if (target) target.focus({ preventScroll: true });
    });
  }

  function closeOverlay({ restoreFocus = true } = {}) {
    if (!state.overlay) return;
    const name = state.overlay;
    const entry = OVERLAYS[name];

    entry.element.classList.remove('is-open');
    entry.element.setAttribute('aria-hidden', 'true');
    entry.element.setAttribute('inert', '');
    dom.scrim.classList.remove('is-open');
    state.overlay = null;

    if (name === 'cart') setCheckoutView(false);

    unlockPageScroll();

    if (restoreFocus) {
      const previous = state.lastFocus;
      state.lastFocus = null;
      if (previous && typeof previous.focus === 'function' && document.contains(previous) && !previous.disabled) {
        window.requestAnimationFrame(() => previous.focus({ preventScroll: true }));
      }
    }
  }

  function getFocusableWithin(root) {
    const candidates = $$(
      'a[href], button:not([disabled]), input:not([disabled]), select:not([disabled]), textarea:not([disabled]), [tabindex]:not([tabindex="-1"])',
      root
    );
    return candidates.filter((element) => {
      if (element.hasAttribute('hidden')) return false;
      if (element.closest('[hidden]')) return false;
      if (element.getAttribute('aria-hidden') === 'true') return false;
      return element.getClientRects().length > 0;
    });
  }

  /* ------------------------------------------------------------------------
     Order lookup (manual assistance)
     ------------------------------------------------------------------------ */
  function setOrderError(message) {
    if (message) {
      dom.orderError.textContent = message;
      dom.orderError.hidden = false;
      dom.inputShell.classList.add('has-error');
      dom.orderInput.setAttribute('aria-invalid', 'true');
    } else {
      dom.orderError.textContent = '';
      dom.orderError.hidden = true;
      dom.inputShell.classList.remove('has-error');
      dom.orderInput.removeAttribute('aria-invalid');
    }
  }

  function handleOrderLookup(event) {
    event.preventDefault();
    const value = dom.orderInput.value.trim();
    dom.orderResult.hidden = true;

    if (!value) {
      setOrderError('请输入订单号或邮箱后再查询。');
      dom.orderInput.focus({ preventScroll: true });
      return;
    }

    if (value.length < 3) {
      setOrderError('输入的内容似乎不完整，请检查后再试。');
      dom.orderInput.focus({ preventScroll: true });
      return;
    }

    setOrderError('');
    dom.orderResult.hidden = false;
  }

  /* ------------------------------------------------------------------------
     Event wiring
     ------------------------------------------------------------------------ */
  function bindEvents() {
    dom.themeToggle.addEventListener('click', () => {
      setTheme(state.theme === 'dark' ? 'light' : 'dark', { persist: true });
    });

    // Plan selector: click + arrow-key support for the radio group.
    dom.planPicker.addEventListener('click', (event) => {
      const option = event.target.closest('.plan-option');
      if (!option) return;
      selectPlan(option.dataset.plan, { focus: true });
    });

    dom.planPicker.addEventListener('keydown', (event) => {
      const keys = ['ArrowRight', 'ArrowDown', 'ArrowLeft', 'ArrowUp', 'Home', 'End'];
      if (!keys.includes(event.key)) return;
      event.preventDefault();

      const currentIndex = Math.max(0, PLANS.findIndex((plan) => plan.id === state.selectedPlanId));
      let nextIndex = currentIndex;
      if (event.key === 'ArrowRight' || event.key === 'ArrowDown') nextIndex = (currentIndex + 1) % PLANS.length;
      if (event.key === 'ArrowLeft' || event.key === 'ArrowUp') nextIndex = (currentIndex - 1 + PLANS.length) % PLANS.length;
      if (event.key === 'Home') nextIndex = 0;
      if (event.key === 'End') nextIndex = PLANS.length - 1;
      selectPlan(PLANS[nextIndex].id, { focus: true });
    });

    // Product card / purchase
    dom.addToCart.addEventListener('click', () => {
      const plan = selectedPlan();
      if (!plan) return;
      const current = state.cart[plan.id] || 0;
      if (current >= MAX_QTY) {
        showToast(`购物车中的${plan.name}已达每单上限（${MAX_QTY} 件）。`);
        return;
      }
      updatePlanQty(plan.id, current + 1);
      openOverlay('cart', dom.addToCart);
    });

    dom.categoryCard.addEventListener('click', () => {
      dom.categoryCard.classList.remove('is-pulsing');
      dom.row.classList.remove('is-highlight');
      void dom.categoryCard.offsetWidth;
      dom.categoryCard.classList.add('is-pulsing');
      dom.row.classList.add('is-highlight');

      dom.row.scrollIntoView({
        behavior: window.matchMedia('(prefers-reduced-motion: reduce)').matches ? 'auto' : 'smooth',
        block: 'nearest',
      });

      if (state.highlightTimer) window.clearTimeout(state.highlightTimer);
      state.highlightTimer = window.setTimeout(() => {
        dom.categoryCard.classList.remove('is-pulsing');
        dom.row.classList.remove('is-highlight');
      }, 1200);
    });

    // Open / close overlays
    dom.cartOpen.addEventListener('click', () => openOverlay('cart', dom.cartOpen));
    document.addEventListener('click', (event) => {
      const opener = event.target.closest('[data-open]');
      if (!opener) return;
      event.preventDefault();
      openOverlay(opener.dataset.open, opener);
    });
    $$('[data-close]').forEach((button) => {
      button.addEventListener('click', () => closeOverlay());
    });
    dom.scrim.addEventListener('click', () => closeOverlay());

    // Cart line controls are delegated because lines are re-rendered on change.
    dom.cartItems.addEventListener('click', (event) => {
      const button = event.target.closest('button[data-cart-action]');
      if (!button || button.disabled) return;

      const plan = getPlan(button.dataset.plan);
      if (!plan) return;
      const action = button.dataset.cartAction;
      const current = state.cart[plan.id] || 0;

      if (action === 'plus') {
        updatePlanQty(plan.id, current + 1);
        focusCartControl(plan.id, ['plus', 'minus']);
        return;
      }

      if (action === 'minus') {
        const next = Math.max(0, current - 1);
        updatePlanQty(plan.id, next);
        if (next === 0) {
          const remaining = getCartLines();
          if (remaining.length === 0) focusEmptyCartAction();
          else focusCartControl(remaining[0].plan.id, ['minus', 'plus']);
        } else {
          focusCartControl(plan.id, ['minus', 'plus']);
        }
        return;
      }

      if (action === 'remove') {
        updatePlanQty(plan.id, 0);
        const remaining = getCartLines();
        if (remaining.length === 0) focusEmptyCartAction();
        else focusCartControl(remaining[0].plan.id, ['minus', 'plus', 'remove']);
      }
    });

    dom.checkoutBtn.addEventListener('click', () => {
      if (getTotalQty() <= 0) return;
      setCheckoutView(true);
      dom.backToCart.focus({ preventScroll: true });
    });
    dom.backToCart.addEventListener('click', () => {
      setCheckoutView(false);
      dom.checkoutBtn.focus({ preventScroll: true });
    });
    dom.goPay.addEventListener('click', goToPayment);

    // Order lookup
    dom.orderForm.addEventListener('submit', handleOrderLookup);
    dom.orderInput.addEventListener('input', () => {
      if (!dom.orderError.hidden) setOrderError('');
      dom.orderResult.hidden = true;
    });

    // Toast
    dom.toastClose.addEventListener('click', hideToast);

    // Keyboard support for overlays
    document.addEventListener('keydown', (event) => {
      if (event.key === 'Escape' && state.overlay) {
        event.preventDefault();
        closeOverlay();
        return;
      }

      if (event.key !== 'Tab' || !state.overlay) return;

      const entry = OVERLAYS[state.overlay];
      const root = entry.root();
      const focusable = getFocusableWithin(root);

      if (focusable.length === 0) {
        event.preventDefault();
        root.focus({ preventScroll: true });
        return;
      }

      const first = focusable[0];
      const last = focusable[focusable.length - 1];
      const active = document.activeElement;
      const activeIsInside = root.contains(active);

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

  /* ------------------------------------------------------------------------
     Boot
     ------------------------------------------------------------------------ */
  function init() {
    const savedTheme = readStorage(STORAGE_KEYS.theme);
    setTheme(savedTheme === 'dark' ? 'dark' : 'light');
    hydrateContact();

    state.selectedPlanId = PLANS[0].id;
    state.cart = loadCart();
    renderPlanOptions();
    renderSelectedPlan();
    renderCart();

    bindEvents();

    // Welcome pill appears once on each load, like a quiet storefront notice.
    state.welcomeTimer = window.setTimeout(() => {
      if (state.overlay) return;
      showToast('欢迎来到 litian，Susano 现已上架。', 6200);
    }, 650);
  }

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', init, { once: true });
  } else {
    init();
  }
})();
