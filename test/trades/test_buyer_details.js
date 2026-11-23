const {deepStrictEqual, rejects, throws} = require('node:assert/strict');
const {test} = require('node:test');

const {asKey} = require('./fixtures/serve_trade_offer');
const fitPayerNote = require('./../../trades/fit_payer_note');
const holdInvoiceForTrade = require('./../../trades/hold_invoice_for_trade');
const {makePayerOffer} = require('./fixtures/serve_trade_offer');
const {makeTestLnd} = require('./fixtures/serve_trade_offer');
const openBuyerDetails = require('./../../trades/open_buyer_details');
const {recordKey} = require('./fixtures/serve_trade_offer');
const sealBuyerDetails = require('./../../trades/seal_buyer_details');
const {serviceId} = require('./fixtures/serve_trade_offer');
const tradeMemo = require('./../../trades/trade_memo');

const charsOf = text => Array.from(text);
const contactSecret = '0c'.repeat(32);
const hexAsUtf8 = hex => Buffer.from(hex, 'hex').toString('utf8');
const longNote = 'n'.repeat(300);
const wideNote = '\u00e9'.repeat(300);
const nonce = '0a'.repeat(16);
const nextCount = start => charsOf(start).length + 1;
const oneMore = (text, start) => charsOf(text).slice(0, nextCount(start));
const otherNonce = '0b'.repeat(16);
const payerOffer = makePayerOffer({});
const shortNote = '@alex';

// Seal buyer details and open them again, with the nonce they were sealed to
// or another one
const sealAndOpen = args => openBuyerDetails({
  key: recordKey,
  nonce: args.open_nonce || nonce,
  sealed: sealBuyerDetails({...args.buyer, nonce, key: recordKey}).sealed,
  service_id: serviceId,
});

// Check a note fits, and that the suggested start of a note that does not
// fit is the longest start that fits
const fitNote = ({note}) => {
  const buyer = {payer_id: asKey(2), payer_offer: payerOffer};

  const fit = fitPayerNote({...buyer, note, service_id: serviceId});

  // Exit early when the note fits
  if (fit.is_fitting) {
    return {is_fitting: true};
  }

  const suggested = hexAsUtf8(fit.suggested_value);

  const next = oneMore(note, suggested).join('');

  return {
    is_fitting: false,
    is_next_fitting: fitPayerNote({
      ...buyer,
      note: next,
      service_id: serviceId,
    })
    .is_fitting,
    is_start: note.startsWith(suggested),
    is_suggested_fitting: fitPayerNote({
      ...buyer,
      note: suggested,
      service_id: serviceId,
    })
    .is_fitting,
  };
};

// Make a hold invoice for a buyer, and open the buyer details in its memo
const holdAndOpen = async ({buyer}) => {
  const invoices = [];

  const {lnd} = makeTestLnd({invoices, lookups: {}});

  await holdInvoiceForTrade({
    buyer,
    lnd,
    expires_at: new Date(Date.now() + 60000).toISOString(),
    key: recordKey,
    mtokens: '1000',
    secret_id: '0f'.repeat(16),
    service_id: serviceId,
  });

  const [{memo}] = invoices;

  const read = tradeMemo({memo, service_id: serviceId});

  return {
    buyer: openBuyerDetails({
      key: recordKey,
      nonce: read.nonce,
      sealed: read.sealed,
      service_id: serviceId,
    }),
    is_short: Buffer.byteLength(memo) <= 639,
  };
};

const tests = [
  {
    args: {
      buyer: {
        contact_secret: contactSecret,
        note: shortNote,
        payer_id: asKey(2),
        payer_offer: payerOffer,
        service_id: serviceId,
      },
    },
    description: 'Buyer details are opened again',
    expected: {
      contact_secret: contactSecret,
      is_note_delivery: false,
      note: shortNote,
      payer_id: asKey(2),
      payer_offer: payerOffer,
    },
    method: sealAndOpen,
  },
  {
    args: {
      buyer: {
        is_note_delivery: true,
        note: shortNote,
        payer_id: asKey(2),
        service_id: serviceId,
      },
    },
    description: 'Buyer details mark a secret delivered to the payer note',
    expected: {
      contact_secret: undefined,
      is_note_delivery: true,
      note: shortNote,
      payer_id: asKey(2),
      payer_offer: undefined,
    },
    method: sealAndOpen,
  },
  {
    args: {buyer: {payer_id: asKey(2), service_id: serviceId}},
    description: 'Buyer details can be only the payer id',
    expected: {
      contact_secret: undefined,
      is_note_delivery: false,
      note: undefined,
      payer_id: asKey(2),
      payer_offer: undefined,
    },
    method: sealAndOpen,
  },
  {
    args: {
      buyer: {payer_id: asKey(2), service_id: serviceId},
      open_nonce: otherNonce,
    },
    description: 'Buyer details only open with the nonce of their invoice',
    error: 'Unsupported state or unable to authenticate data',
    method: sealAndOpen,
  },
  {
    args: {
      buyer: {
        contact_secret: contactSecret,
        note: shortNote,
        payer_id: asKey(2),
        payer_offer: payerOffer,
      },
    },
    description: 'An invoice memo keeps the buyer details',
    expected: {
      buyer: {
        contact_secret: contactSecret,
        is_note_delivery: false,
        note: shortNote,
        payer_id: asKey(2),
        payer_offer: payerOffer,
      },
      is_short: true,
    },
    method: holdAndOpen,
  },
  {
    args: {
      buyer: {note: longNote, payer_id: asKey(2), payer_offer: payerOffer},
    },
    description: 'An invoice is not made with a note that does not fit',
    error: [400, 'ExpectedBuyerDetailsToFitInTradeInvoiceMemo'],
    method: holdAndOpen,
  },
  {
    args: {note: shortNote},
    description: 'A short note fits in the memo',
    expected: {is_fitting: true},
    method: fitNote,
  },
  {
    args: {note: longNote},
    description: 'The longest start of a long note that fits is suggested',
    expected: {
      is_fitting: false,
      is_next_fitting: false,
      is_start: true,
      is_suggested_fitting: true,
    },
    method: fitNote,
  },
  {
    args: {note: wideNote},
    description: 'A suggested note is whole characters',
    expected: {
      is_fitting: false,
      is_next_fitting: false,
      is_start: true,
      is_suggested_fitting: true,
    },
    method: fitNote,
  },
];

tests.forEach(({args, description, error, expected, method}) => {
  test(description, async () => {
    // Exit early when a method that returns a promise is expected to fail
    if (Array.isArray(error)) {
      return await rejects(method(args), error, 'Got expected error');
    }

    if (!!error) {
      throws(() => method(args), new Error(error), 'Got expected error');

      return;
    }

    deepStrictEqual(await method(args), expected, 'Got expected result');
  });
});
