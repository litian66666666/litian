/* ==========================================================================
   litian · 站点配置
   --------------------------------------------------------------------------
   商品套餐、价格以及收款联系方式都集中在这里。
   注意：这是纯前端站点，价格与订单状态都保存在访客自己的浏览器中，
   不能替代服务端订单校验。
   ========================================================================== */
window.LITIAN_CONFIG = Object.freeze({
  product: Object.freeze({
    id: 'susano',
    name: 'Susano',
    alias: '须佐',
    category: 'FiveM',
    maxQtyPerPlan: 99,
    plans: Object.freeze([
      Object.freeze({ id: 'monthly', name: '月卡', en: 'MONTHLY', price: 138 }),
      Object.freeze({ id: 'quarterly', name: '季卡', en: 'QUARTERLY', price: 188 }),
      Object.freeze({ id: 'lifetime', name: '永久卡', en: 'LIFETIME', price: 260 }),
    ]),
  }),

  payment: Object.freeze({
    method: 'wechat',
    qrImage: 'assets/payment-wechat.jpg',
    qrAlt: '微信支付收款码',
    contactLabel: '客服 QQ',
    contact: '2690495197',
    successMessage: '请联系qq2690495197拿到你的密钥',
  }),

  storage: Object.freeze({
    theme: 'litian.theme.v1',
    cart: 'litian.cart.v2',
    order: 'litian.pendingOrder.v2',
  }),
});
