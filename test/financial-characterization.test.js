'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');

const pricing = require('../lib/pricing');
const tax = require('../lib/tax');
const invoice = require('../lib/invoice');
const reports = require('../lib/reports');

function riceOrder(overrides = {}) {
  const items = [{
    id: 1,
    sku: 'GRN-001',
    name: 'Rice',
    hsn: '1006',
    price: 100,
    qty: 1
  }];
  const totals = pricing.computeTotals(items, 'WELCOME');

  return {
    id: 101,
    date: '05/12/2026',
    customer: 'In-memory customer',
    paymentMode: 'cash',
    status: 'completed',
    items,
    coupon: 'WELCOME',
    subtotal: totals.subtotal,
    discount: totals.discount,
    tax: totals.tax,
    total: totals.total,
    ...overrides
  };
}

test('CURRENT BEHAVIOUR — tax module resolves HSN slabs and explicit GST rates', () => {
  assert.equal(tax.getRateForItem({ hsn: '1006' }), 0.05);
  assert.equal(tax.getRateForItem({ hsn: '0902' }), 0.18);
  assert.equal(tax.getRateForItem({ hsn: 'unknown' }), 0.18);
  assert.equal(tax.getRateForItem({ hsn: '1006', gstRate: 12 }), 0.12);
});

test('CURRENT BEHAVIOUR — billed totals apply WELCOME discount before HSN GST', () => {
  const items = [{
    id: 1,
    name: 'Rice',
    hsn: '1006',
    price: 100,
    qty: 1
  }];

  assert.deepEqual(pricing.computeTotals(items, 'WELCOME'), {
    subtotal: 100,
    discount: 5,
    taxable: 95,
    tax: 4.75,
    cgst: 2.38,
    sgst: 2.37,
    total: 99.75,
    lines: [{
      id: 1,
      name: 'Rice',
      hsn: '1006',
      gstPercent: 5,
      gross: 100,
      discount: 5,
      taxable: 95,
      tax: 4.75,
      net: 99.75
    }]
  });
});

test('invoice GST breakdown and totals match the amount billed for an HSN item with a coupon', () => {
  const order = riceOrder();
  const figures = invoice.computeInvoiceFigures(order);

  assert.deepEqual({
    subtotal: figures.subtotal,
    discount: figures.discount,
    tax: figures.tax,
    cgst: figures.cgst,
    sgst: figures.sgst,
    total: figures.total,
    lineGstPercent: figures.rows[0].gstPercent,
    lineTax: figures.rows[0].lineTax
  }, {
    subtotal: 100,
    discount: 5,
    tax: 4.75,
    cgst: 2.38,
    sgst: 2.37,
    total: 99.75,
    lineGstPercent: 5,
    lineTax: 4.75
  });

  assert.equal(order.tax, 4.75);
  assert.equal(order.total, 99.75);
});

test('invoice follows pricing coupon rules for inactive and below-minimum DIWALI20', () => {
  const items = [{ id: 1, name: 'Rice', hsn: '1006', price: 100, qty: 1 }];

  const figures = invoice.computeInvoiceFigures({ items, coupon: 'DIWALI20' });
  const billed = pricing.computeTotals(items, 'DIWALI20');

  assert.equal(figures.discount, billed.discount);
  assert.equal(figures.total, billed.total);
  assert.equal(figures.discount, 0);
  assert.equal(figures.total, 105);
});

test('reconciliation matches billed figures and skips cancelled orders', () => {
  const active = riceOrder();
  const cancelled = riceOrder({ id: 102, status: 'cancelled' });
  const result = reports.getGstReconciliation({ orders: [active, cancelled] });

  assert.equal(result.totalChecked, 1);
  assert.equal(result.mismatchCount, 0);
  assert.equal(result.totalDelta, 0);
  assert.deepEqual(result.rows[0], {
    orderId: 101,
    date: '05/12/2026',
    customer: 'In-memory customer',
    coupon: 'WELCOME',
    ledgerSubtotal: 100,
    ledgerDiscount: 5,
    ledgerTax: 4.75,
    ledgerTotal: 99.75,
    invoiceDiscount: 5,
    invoiceTax: 4.75,
    invoiceTotal: 99.75,
    delta: 0,
    matched: true
  });
});

test('rendered invoice shows billed GST and total without a false mismatch warning', () => {
  const html = invoice.render(riceOrder());

  assert.match(html, /GST %<\/th>/);
  assert.match(html, /<td class="r">5%<\/td>/);
  assert.match(html, /CGST \+ SGST \(Total GST\)<\/td><td class="r">₹4\.75/);
  assert.match(html, /Invoice Total<\/td><td class="r">₹99\.75/);
  assert.doesNotMatch(html, /Accountant Reconciliation Notice/);
});
