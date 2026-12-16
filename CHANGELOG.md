# Versions

## Version 12.3.0

- `buyTradeSecret`: Add `tries` to ask a seller that does not answer for an
    invoice again, and `resending` to be told when it is asked again
- `getOfferInvoice`: Add `tries` to send a request again when no reply
    arrives in time, and `resending` to be told when it is sent again
- `manageTrades`: Buy Secret asks a seller that does not answer up to 3 times

## Version 12.2.0

- `serveOpenTrade`: Add `is_new` to start selling a trade that was just
    created without looking up its past sales, and log the offer as soon as
    selling starts
- `serviceTradeOffer`: Add `is_new` to start without looking up the invoices
    of a trade that was just created
- `serviceTradeOffer`: Add `held`, `left` and `sold` counts of secrets to the
    `start` and `idle` events

## Version 12.1.0

- `serveOpenTrade`: Add method to serve an open trade from its service
    record, like the trades menu does: it logs the offer and each sale,
    starts again after a failure that can pass, and ends when the trade is
    sold out or its offer expires
- `serviceRecordType`: Add method to read which service a service record is
    for, support or trade secrets, without opening the record
- `serviceTradeOffer`: Add `idle` event for when the service has started and
    no secret can go in a new invoice for now

## Version 12.0.0

- `buyTradeSecret`: Add `confirm` to confirm a payment with the fee of its
    route before it is made, in place of `max_fee_mtokens`
- `manageTrades`: Add open trades that sell secrets with a trade offer, and
    Manage Trade to serve and restock them with their service record
- `manageTrades`: Add buying from a trade offer, and opening the secret of a
    paid trade invoice again
- `payOfferInvoice`: Add `confirm` to confirm a payment with the fee of its
    route before it is made, in place of `max_fee_mtokens`
- `serviceSupportOffer`: Invoices expire after three days, up from an hour,
    so that payers that add blocks to the time limit of a payment can pay
- `serviceSupportOffer`: Send up to 20 invoices an hour in a large onion
    message when they do not fit in a reply of the size of their request

### Breaking Changes

- `createAnchoredTrade`: Remove method to create an anchored open trade
- `getAnchoredTrade`: Remove method to get an anchored open trade
- `manageTrades`: Remove anchored open trades: listing, serving, and buying
    them. Open trades made before this version can no longer be served or
    bought: sell them again as a new open trade
- `manageTrades`: Remove experimental channel trades
- `serviceAnchoredTrades`: Remove method to serve anchored open trades

## Version 11.2.0

- `buyTradeSecret`: Add method to buy the secret of a trade offer
- `completeOffToOnSwap`: Add `max_deposit` and `max_swap_fee` to limit what
    is paid for a swap
- `createTradeOffer`: Add method to create a BOLT 12 offer that sells secrets
- `getOfferInvoice`: Add `convert_fiat` to pay offers priced in a currency,
    and `records` to add records to invoice requests
- `getOfferInvoice`: Add `is_large` to send the invoice request in a large
    onion message, so that a larger invoice can be sent back
- `getTradeSale`: Add method to confirm a sale of a trade from its preimage
- `getTradeSecrets`: Add method to list the secrets of a trade, which sold,
    and the payer notes of buyers that they were sent to
- `joinGroupChannel`: Add `max_capacity` to limit the size of group channels
- `openTradeSecret`: Add method to open the secret of a paid trade invoice
- `servicePaidRequests`: Limit the requests served at once and in an hour,
    with `PAID_SERVICES_MAX_REQUESTS_PER_HOUR` to change the hourly limit,
    and keep 5 tokens of each request
- `serviceTradeOffer`: Add method to sell each secret of a trade offer once,
    and give secrets sold to regular buyers to `deliver`, with their bLIP 42
    payer offer or payer note
- `updateTradeSecrets`: Add method to change the secrets of a trade offer

## Version 11.1.0

- `completeOffToOnSwap`: Add `unilateral_claims` event to back up claims

## Version 11.0.1

- `completeOffToOnSwap`: Add method to complete an off to on swap request
- `decodeLoopResponse`: Add method to decode the Loop service response details
    of a swap out request
- `decodeOffToOnRestart`, `encodeOffToOnRestart`: Add methods to encode and
    decode the restart details of an off to on swap request
- `requestLoopOut`: Add method to request a swap out from the Loop service
- `startOffToOnSwap`: Add method to start an off to on swap request

### Breaking Changes

- `servicePaidRequests`: Remove service `relay`

## Version 10.3.3

- `getOfferInvoice`: Add support for offer paths that start at the payer
- `serviceSupportOffer`: Add support for reply paths that start at the node

## Version 10.2.0

- `serviceSupportOffer`: Add `start` event with the support offer

## Version 10.1.0

- `createSupportOffer`: Add `introduction` to start the created offer path

## Version 10.0.0

- `getOfferInvoice`: Add `features` to show the features of the invoice
- `getOfferInvoice`: Add support for offers with an issuer id and no paths

### Breaking Changes

- `getOfferInvoice`: Refuse offers with an amount in a currency
- `getOfferInvoice`: Seed derived `payer_key_index` replaces `payer_secret`

## Version 9.3.0

- `getOfferInvoice`: Add `description` and `paths` to show and pay the invoice

## Version 9.2.0

- `getOfferInvoice`: Add method to get an invoice for a BOLT 12 offer
- `payOfferInvoice`: Add method to pay a BOLT 12 invoice

## Version 9.1.0

- `createGroupFanout`: Fix error response for an invalid key spend signature
- `createSupportOffer`: Add method to create a support offer
- `serviceSupportOffer`: Add method to receive payments to a support offer

## Version 9.0.1

### Breaking Changes

- `changeChannelCapacity`: Remove method to change channel capacity

## Version 8.0.7

### Breaking Changes

- node.js 20 is no longer supported, node.js 22+ required

## Version 7.0.3

### Breaking Changes

- node.js 18 is no longer supported, node.js 20+ required

## Version 6.2.3

- `createGroupFanout`, `joinGroupFanout`: Add methods to make and join fanouts

## Version 6.1.7

- `manageSwap`: Add support for Loop Out to external address

## Version 6.0.0

### Breaking Changes

- node.js 16 is no longer supported, node.js 18+ required

## Version 5.0.5

- `manageTrades`: Fix advertising trades with a TorV3 network address

## Version 5.0.4

- `createGroupChannel`, `joinGroupChannel`, `manageGroupJoin`: Double check
    open channel acceptance when peering

## Version 5.0.0

- 'createGroupChannel': Repeatedly broadcast chain transaction

### Breaking Changes

- node.js 14 is no longer supported, node.js 16+ required

## Version 4.3.5

- `createGroupChannel`: Show members that are present

## Version 4.2.2

- `manageSwap`: Add support for P2TR output addresses

## Version 4.1.0

- `createGroupChannel`: Add `members` to restrict and order group membership

## Version 4.0.5

- `manageTrades`: Fix connection to seller failing

## Version 4.0.1

- `createGroupChannel`: Add method to coordinate a channel group
- `joinGroupChannel`: Add method to join a channel group

### Breaking Changes

- Node.js version 14 or higher is now required

## Version 3.21.0

- `manageSwap`: Add recovery for swap requests
- `manageSwap`: Add support for experimental Lightning Loop MuSig2 Taproot swap

## Version 3.20.3

- `manageGroupJoin`: Allow coordinating pair when funds are below the capacity

## Version 3.20.2

- `manageGroupJoin`: Allow opening a pair channel when funds are below capacity

## Version 3.20.1

- `manageTrades`: Fix seller connection when not peered

## Version 3.20.0

- `manageGroupJoin`: Add support for 2 person groups

## Version 3.19.2

- `manageSwap`: Add support for inbound peer constraint
- `manageSwap`: Add support for external sweep address

## Version 3.18.0

- `manageGroupJoin`: Add conflict tx for safe funded pending channel deletion

## Version 3.17.2

- `manageGroupJoin`: Add method to coordinate or join a channels group

## Version 3.16.3

- `manageSwap`: Add external funding, conf target setting, keysend pushes

## Version 3.15.4

- `manageSwap`: Add method to execute submarine swaps on testnet

## Version 3.14.5

- `manageTrades`: Fix connecting to sellers when not already connected

## Version 3.14.4

- `manageTrades`: Fix listing of trades that have fiat-pricing

## Version 3.14.1

- `manageTrades`: Add support for dynamic fiat-priced trades

## Version 3.13.2

- `acceptTrade`: Fix `logger` to be documented as an arg and optional

## Version 3.13.0

- `manageTrades`: Add support for experimental channel trades

## Version 3.12.2

- `serviceOpenTrade`: Fix regtest network support

## Version 3.12.1

- `balancedOpenRequest`: Add method to derive balanced open proposal details

## Version 3.11.4

- `changeChannelCapacity`: Add `nodes` to allow moving channel to another node

## Version 3.10.0

- `createAnchoredTrade`: Add method to create an anchored open trade
- `getAnchoredTrade`: Add method to get an anchored open trade

## Version 3.9.1

- `decodeTrade`: Add method to decode a trade-secret

## Version 3.8.0

- `encodeTrade`: Add method to encode a trade-secret
- `serviceAnchoredTrades`: Add method to serve open trade-secrets

## Version 3.7.0

- `changeChannelCapacity`: Add support for decreasing funds into a new channel

## Version 3.6.0

- `manageTrades`: Add support for persistent open trades
- `manageTrades`: Add expiration dates to open trades
- `manageTrades`: Support longer-lived open trade scenarios
- `manageTrades`: Show final encoded trade when requesting open trade
- `manageTrades`: Check for RPC signer support before trading

## Version 3.5.1

- `changeChannelCapacity`: Allow changing private/public status of channel

## Version 3.4.0

- `changeChannelCapacity`: Fix broken preservation of channel announce status
- `manageTrades`: Add support for open-ended trades

## Version 3.3.0

- `changeChannelCapacity`: Add method to change a channel's capacity

## Version 3.2.0

- `makePeerRequest`: Add method to make peer messaging requests
- `servicePeerRequests`: Add method to handle peer messaging requests

## Version 3.1.2

- `manageTrades`: Add method to create and interact with secret trades

## Version 3.0.0

- `servicePaidRequests`: Add service `invoice` request a payment request
- `servicePaidRequests`: Adjust `relay` service to execute retries on failure

### Breaking Changes

- `makeServiceRequest`: Change `paywall` to `invoice`

## Version 2.1.1

- Correct `relay` service summation of sending amount and fee

## Version 2.1.0

- Add service `connect` to allow requesting a peer connection

## Version 2.0.3

- `makeServiceRequest`: Switch back to regular payment call

## Version 2.0.1

- Add service `relay`

### Breaking Changes

- Add client data type to specify a payment request type field

## Version 1.1.0

- Add service: `activity`

## Version 1.0.0

- Add services: `schema`, `services`, `ping`, `profile`, `inbox`, `network`
