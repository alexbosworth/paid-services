```
Title: Trade Secrets
Status: Draft
Author: Alex Bosworth
Created: 2026-11-20
License: MIT
```

# Trade Secrets

## Abstract

This document describes trade secrets: short secrets, like codes, places, or
invite links, that a seller sells with a BOLT 12 offer, each to one buyer. One
offer can sell one secret, or a number of them, like a set of invite codes,
and buyers see the same single offer either way. The offer is a normal BOLT 12
offer with a label. A buyer says in its invoice request that it can open the
secret, or gives the seller a way to send it the secret, like an offer of its
own or a handle in its payer note, and the seller only sends an invoice to a
buyer that does one or the other, so a wallet that cannot get the secret has
nothing to pay. Each invoice for the offer carries one secret, sealed to the
payment preimage of that invoice, so the buyer can only read it once it has
paid. The seller holds payments until it chooses one for each secret, so that
each secret is sold once.

## Copyright

This document is licensed under the MIT license.

## Motivation

Some things are worth paying for once, and only to one person: the code to a
locker, the place where something was left, a key to a file, a ticket. The
seller wants to be paid before it tells, and the buyer wants to be told
when it pays, with no one in between that both have to trust.

A Lightning payment already gives the payer a secret: the payment preimage,
which the payer only learns when the payment succeeds. Sealing the secret
for sale to the preimage of an invoice makes paying the invoice and learning
the secret one step. A BOLT 12 offer can be printed, shown, or published
under a human readable name, and a buyer's wallet asks the seller for an
invoice with an onion message, so the seller needs no web server, and the
buyer does not reveal itself to one.

## Specification

The key words "MUST", "MUST NOT", "SHOULD", "SHOULD NOT", and "MAY" are to be
interpreted as described in RFC 2119 and RFC 8174 when, and only when, they
appear in all capitals.

### Conventions

The conventions are those of [Support Offers](support.md#conventions). The
offer label is the service label of [Support Offers](support.md#service-label).

The seller is the recipient of invoice requests for a trade offer, and the
buyer is the payer that pays one of its invoices.

### Service Label

A trade offer is labeled with an `offer_service` record with these values:

| Record | Value |
|--------|-------|
| `service_type` | `2975068355` |
| `service_version` | `1` |
| `service_id` | 16 bytes |

The service type was chosen at random from below 2^32, as Support Offers
asks of service types that other documents define. A trade offer has no
`service_sequence`: a trade offer is not changed, and a seller that wants to
sell on other terms makes a new trade offer.

### Trade Offer

An offer is a trade offer when its label has `service_type` `2975068355`,
`service_version` `1`, and a `service_id`, it has a network, and it has
`offer_issuer_id`, `offer_paths`, `offer_description`, and `offer_amount`,
with or without `offer_currency`, and no `offer_quantity_max`. A reader MUST
treat any other offer as a normal BOLT 12 offer, including a labeled offer
that does not meet all of these.

The writer of a trade offer:

- MUST set `offer_service` to a label with `service_type` `2975068355`,
    `service_version` `1`, and a `service_id` of 16 bytes from a
    cryptographically secure random source, which it MUST NOT use for another
    offer.
- MUST set `offer_amount` to the price, in millisatoshis or, with
    `offer_currency`, in the minor units of the currency, as BOLT 12 encodes
    it.
- MUST set `offer_description` to a description of what one purchase gets,
    like one invite, and SHOULD keep it to 100 characters or fewer.
- MAY set `offer_absolute_expiry` to when it stops selling, and MAY leave it
    out to keep selling as long as it has secrets.
- MUST set `offer_paths`, and MUST NOT set `offer_quantity_max`.
- MUST sell each secret of a trade offer once, as described in Selling Once.

### Invoice Request Trade Secret

A buyer says that it can open the secret of an invoice with this invoice
request record, in the BOLT 12 experimental range for invoice request
records:

| Type | Name | Value |
|------|------|-------|
| 2000805809 | `invreq_trade_secret` | Empty |

The buyer:

- MUST set `invreq_trade_secret`, with an empty value, in each invoice request
    that it sends for a trade offer, and only when it can open the secret of
    an invoice, as described in Invoice Trade Secret.

The seller:

- MUST NOT send an invoice for an invoice request that has no
    `invreq_trade_secret`, unless it sends the secret to the buyer as
    described in Sending the Secret to the Payer Offer, or delivers it as
    described in Delivering to the Payer Note, and SHOULD otherwise reply to
    it with an invoice error, with `error` set to `TradeSecretPayerRequired`
    and `erroneous_field` set to `2000805809`, or as Delivering to the Payer
    Note describes.
- MUST ignore the value of `invreq_trade_secret`.
- SHOULD NOT refuse an invoice request with `invreq_trade_secret` because
    of its `invreq_payer_note`, as the buyer opens the secret from the
    invoice, and the note is not a way to deliver it.

### Invoice Trade Secret

The secret goes in this invoice record, in the BOLT 12 experimental range
for invoice records:

| Type | Name | Value |
|------|------|-------|
| 3000805807 | `invoice_trade_secret` | The secret, sealed to the payment preimage |

The secret is UTF-8 text of 1 to 100 bytes. It is sealed with
ChaCha20-Poly1305, as RFC 8439 describes, under the key:

```
secret_key = SHA256(SHA256(tag) || SHA256(tag) || payment_preimage || salt)
```

where `tag` is `trade-secret`, `payment_preimage` is the 32 byte preimage of
the `invoice_payment_hash` of the invoice, and `salt` is 16 bytes from a
cryptographically secure random source. The nonce is 12 zero bytes, and
there is no associated data. The value of `invoice_trade_secret` is the
`salt`, then the sealed text, then its 16 byte authentication tag, so it is
33 to 132 bytes long.

The seal is the seal of `invoice_support_note` in Support Offers, with
another `tag`, so the key of one can never open the other.

The seller:

- MUST put `invoice_trade_secret` in every invoice that it sends for a trade
    offer.
- MUST seal the secret as described above, with a new `salt` for each invoice.
- MUST use a new payment preimage, from a cryptographically secure random
    source or derived from a secret that only it knows, for the invoice of
    each invoice request, and MUST NOT use a payment preimage in any other
    invoice.
- MUST NOT leave out `invoice_trade_secret` to make an invoice fit in a reply,
    and MUST reply with an invoice error instead when the invoice does not fit
    with it, as Reply Size in Support Offers describes. The seller MAY leave out
    payment paths to make it fit.

The buyer:

- SHOULD check, before it pays an invoice for a trade offer, that the invoice
    has an `invoice_trade_secret` of 33 to 132 bytes, and SHOULD NOT pay it
    otherwise.
- MAY open `invoice_trade_secret` once its payment succeeds, with the preimage
    that it learns from the payment.
- MUST ignore `invoice_trade_secret` when its value is not 33 to 132 bytes long,
    when it cannot be opened with the preimage, or when it opens to text that is
    not valid UTF-8.
- SHOULD keep the invoice before it pays it, since a payment can succeed even
    when the buyer is interrupted while paying, and the preimage alone cannot
    open the secret.
- SHOULD keep the preimage once its payment succeeds, so that it can open the
    secret again.
- MUST show the secret as text from the seller, set apart from its own text,
    and MUST NOT follow a link in it unless its user chooses to.

A wallet that does not know trade offers asks for an invoice as for a normal
BOLT 12 offer, without `invreq_trade_secret`, so it is sent an invoice
error, and has no invoice to pay.

### Selling Once

A trade offer sells each of its secrets to one buyer. It can have one
secret, or a number of them, like invite codes, that it sells with the same
offer. Every invoice has one of the secrets, sealed to its own payment
preimage, and a buyer only learns the preimage of an invoice when the
seller settles a payment of it. So the seller sells each secret once by
settling one payment of an invoice that has it, and no other.

The seller:

- MUST NOT settle a payment of an invoice of a trade offer until it has
    received the whole payment, and MUST hold the payment until it chooses to
    settle it or fail it.
- MUST NOT put a secret that it sold, or is selling, in a new invoice.
- MAY change the secrets that it sells with a trade offer, like to add new
    ones or drop ones that expired, and MUST fail the payments of invoices
    with a secret that it no longer sells.
- MAY give a secret an expiry, like for an invite link that stops working,
    and then MUST NOT put the secret in an invoice that expires after it
    does, and MUST fail a payment for the secret that it holds once the
    secret has expired.
- SHOULD give a new invoice a secret that no other invoice that can still be
    paid has, while there is one, so that buyers who pay at the same time buy
    different secrets, and MAY give a secret to more than one invoice when
    every secret that is left has one.
- MUST choose the first payment that it holds for a secret as the sale of
    that secret, MUST fail every other payment of every invoice with that
    secret, held or not, and MUST settle only the payment that it chose.
    Payments of invoices with other secrets are not affected.
- MUST fail the other payments for a secret before it settles the one that it
    chose.
- MUST reply to invoice requests for a trade offer that has no secret that it
    can put in a new invoice, like when they are all sold, with an invoice
    error, with `error` set to `TradeSold`, or not reply at all.
- MAY reply to an invoice request with an invoice error, with `error` set to
    `TradeSecretUnavailable`, when the secret that it chose for the invoice
    was sold while it made the invoice.
- MUST remember each sale for as long as it answers for the trade offer, like
    across restarts, so that it never settles a payment of another invoice with
    a secret that it sold.
- MUST NOT reply to an invoice request for a trade offer that has expired, as
    BOLT 12 asks.
- SHOULD make each invoice expire soon, like within an hour, since every
    invoice that has not expired can still be paid until its secret is sold.

A buyer whose payment fails, or whose request is answered with `TradeSold`,
did not buy a secret, and MUST NOT expect to be able to open one. A buyer
whose payment fails, or whose request is answered with
`TradeSecretUnavailable`, MAY ask for a new invoice, which can have another
secret.

### Sending the Secret to the Payer Offer

A regular BOLT 12 wallet has the invoice and, once it pays, the preimage
that opens the secret, but it does not know that the secret is there or how
to open it. It can give the seller a way to reach it: the
`invreq_payer_offer` record of
[bLIP 42](https://github.com/lightning/blips/blob/master/blip-0042.md),
which is an offer of the buyer's own. Once the seller has settled the
buyer's payment, it sends the secret to the buyer, like by paying the secret
back as the `invreq_payer_note` of a small payment to that offer. Such a
buyer trusts the seller to send the secret once it has paid, as it would
for anything it bought with a regular BOLT 12 offer.

The buyer:

- MAY set `invreq_payer_offer` in an invoice request for a trade offer,
    without `invreq_trade_secret`, to be sent the secret.
- MUST NOT set `offer_amount` or `offer_currency` in that payer offer.
- SHOULD set `invreq_contact_secret` with `invreq_payer_offer`, as bLIP 42
    asks, so that its wallet knows a payment back as one from a contact, and
    shows its note.

The seller:

- MAY send an invoice for an invoice request that has no `invreq_trade_secret`
    when the request has an `invreq_payer_offer` that it can send the secret
    to: a valid offer of at most 300 bytes, as bLIP 42 asks, that has not
    expired, with no `offer_amount` and no `offer_currency`, for a chain of
    the trade offer, and when it has a way to send the secret.
- SHOULD NOT send the secret to a buyer that set `invreq_trade_secret`, as
    it opens the secret from the invoice.
- MUST NOT send the secret to the buyer, other than sealed in the invoice,
    before it settles the payment of the sale, since a buyer that had the
    secret could then have its payment fail back.
- MUST, once it settles the payment of the sale of a secret, as described
    in Selling Once, send the secret to the buyer, like by paying the payer
    offer of the request with `invreq_payer_note` set to the secret.
- MUST, when it pays the secret back to a request that has an
    `invreq_contact_secret`, set the same `invreq_contact_secret`, with its
    trade offer as `invreq_payer_offer`, as bLIP 42 asks of a payment to a
    contact.
- MAY leave sending the secret to an operator, and need not pay anything on
    its own.
- SHOULD try again when sending the secret fails, waiting longer each time,
    and SHOULD keep the payer offer with the sale until the secret is sent,
    like across restarts.
- MAY send the secret more than once, like when it cannot tell if sending
    was cut short.
- SHOULD pay the secret back with a small amount, like 1 satoshi.
- MAY get the secret to the buyer in another way that the invoice request
    gives, in place of the payer offer, under the same rules.
- MAY refuse an invoice request with an `invreq_payer_note` that is longer
    than it can keep with the sale, like to give it to whoever sends the
    secret, with an invoice error with `erroneous_field` set to `89` and
    `suggested_value` set to the longest start of the note, in whole UTF-8
    characters, that it can keep.

### Delivering to the Payer Note

Most BOLT 12 wallets let the buyer write an `invreq_payer_note`, and many
cannot give a payer offer. A seller that can reach a buyer at something the
buyer writes in the note, like a handle on a messaging service, can deliver
the secret there.

The seller:

- MAY send an invoice for an invoice request that has no
    `invreq_trade_secret` and no payer offer that it can use, when the
    `invreq_payer_note` is a way that it can deliver the secret to the buyer.
- MUST then follow the rules of Sending the Secret to the Payer Offer, with
    delivery to the note in place of the payer offer: it MUST NOT deliver the
    secret before it settles the payment of the sale, SHOULD try again when
    delivering fails, and SHOULD keep the note with the sale until the secret
    is delivered.
- SHOULD reply to an invoice request that it refuses, when it delivers to
    payer notes, with an invoice error with `erroneous_field` set to `89`,
    and `error` set to what the buyer can write in the note, like "Put your
    @handle in the payer note".
- MAY send the secret, after the fact, to a buyer that shows the payment
    preimage of its sale, like when delivery failed because of a typo in
    the note, and SHOULD first check something that only the buyer knows,
    since the nodes that routed the payment also learn the preimage. The
    invoice that the seller sent the buyer is the best such thing: it went
    to the buyer alone, the seller can check its own signature on it, and
    its secret opens with the preimage. The note that the buyer wrote can
    also serve.

### Prices in a Currency

A trade offer can be priced in a currency, with `offer_amount` and
`offer_currency`. The seller converts the price to millisatoshis at its own
exchange rate, and the buyer checks the converted price at its own exchange
rate before it pays.

The buyer:

- SHOULD NOT set `invreq_amount` in an invoice request for a trade offer in a
    currency, so that the seller converts the price.
- MUST convert the price to millisatoshis at an exchange rate that it chooses,
    and MUST NOT pay an invoice for more than its conversion by more than a
    small margin, like 2%.
- MUST NOT pay a trade offer in a currency when it cannot convert the price.
- MAY send the invoice request again with `invreq_amount` set to a
    `suggested_value` from the seller, when that amount is no more than its
    conversion by more than the same margin.

The seller:

- MUST convert the price to millisatoshis, at an exchange rate that it
    chooses, when it answers each invoice request.
- MUST set the amount of the invoice to its conversion when the request has no
    `invreq_amount`.
- MUST reply to an invoice request with an `invreq_amount` below its conversion
    with an invoice error, with `erroneous_field` set to `82` and
    `suggested_value` set to its conversion, as a `tu64`.
- MUST set the amount of the invoice to `invreq_amount` when it is set and is
    at least its conversion, as BOLT 12 asks.
- SHOULD make an invoice for a price in a currency expire sooner, like within
    30 minutes, since the exchange rate can change.

## Rationale

**Why no anchor invoice?** An earlier design published an invoice that a
buyer first paid to start a trade, and then got the secret over a connection
to the seller. A trade offer needs none of that: the offer is what a buyer
finds and asks, the invoice it gets back already has the secret, and paying
the invoice is the trade. There is nothing to connect to, and no other
message to send.

**Why a payment that is held, for each invoice request?** Every invoice
carries a secret, so every buyer that asks gets a sealed copy of one. What keeps
the secret from being sold twice is that a buyer can only open its copy with
the preimage of its own invoice, which it only learns when the seller
settles its payment. A seller that settled payments as they arrived could
settle two payments that arrive at once. Holding each payment lets the
seller see that it has arrived, choose one, and fail the rest back to their
buyers, who pay nothing.

**Why sell a number of secrets with one offer?** A seller with secrets that
are worth the same, like invite codes to one group, wants buyers to see one
thing for sale. An offer for each code would make buyers pick between them,
and a code could sell out while a buyer was paying for it, when another was
still for sale. One offer is one line item, and every invoice still carries
one sealed secret, so buyers and their wallets do the same thing either way.
New codes can replace ones that expire while the offer stays the same.

**Why can a secret expire?** Some secrets stop working, like an invite link
that a group makes for 90 days. A buyer that paid for one after it stopped
working would get nothing, and one that paid just before would have no time
to use it. So a secret only goes in invoices that expire before it does, and
a payment held for it once it has expired is failed. The seller sets the
expiry early enough that a buyer has time to use the secret.

**Why can a trade offer have no expiry?** Each secret can have its own expiry,
and a seller with nothing left to sell answers `TradeSold`. A seller can also
add secrets to the same offer, so an offer that expires would end a trade
that could still be restocked, and its buyers would need a new offer.

**Why share a secret between invoices when every secret has one?** An invoice
holds its secret until it expires. A seller that gave each secret to only
one invoice at a time could run out of secrets to put in invoices while
others wait to be paid, and anyone could keep every secret from being sold
by asking for invoices and not paying them. Sharing a secret only when every
secret that is left has an invoice keeps buyers who pay at the same time
apart while there are secrets for each of them, and the first payment for a
shared secret buys it.

**Why does the buyer have to say that it can open the secret?** A wallet
that does not know trade offers would pay one like any other offer, and its
user would pay for a secret that the wallet cannot show. The seller only
sends an invoice to a buyer that says it can open the secret, so such a
wallet is sent an invoice error, and has nothing to pay. The seller checks
this itself, so it holds whatever the wallet does.

**Why send the secret to a payer offer?** A trade offer that only aware
wallets could pay would be a BOLT 12 offer in name only. bLIP 42 already lets
a payer give an offer of its own, so that the payee can pay it back, and the
payer note of a payment is text that wallets show. So a regular wallet that
gives a payer offer can buy the secret, and gets it as a payment with a note,
with nothing new to know.

**Why may the seller leave sending the secret to an operator?** A seller
that paid every payer offer on its own would make a payment for anyone who
asked, to an offer that the buyer picked, so a seller can keep its own
funds still and have an operator, or code that it trusts, send each secret.

**Why give the contact secret back?** bLIP 42 asks wallets to show the
payer notes of payments from contacts, and to hide the notes of payers that
they do not know. A buyer that gave its contact secret has made the seller
a contact, and a payment back with the same secret is known as one from
that contact, so its note, which is the secret, is shown.

**Why settle before sending the secret?** The payer note is in the
invoice request that the seller sends to the payer offer, so the buyer has
the secret as soon as that request arrives, before any payment is made. A
seller that paid the secret back first, and failed the held payment when
paying back failed, could be made to give the secret away: the buyer would
take the note, never answer with an invoice, and get its funds back. Sealing
the secret to the payment preimage does not have this problem, since the
buyer can only open it once the payment settles, so only a buyer that does
not open the secret itself is asked to trust the seller.

**Why deliver to the payer note?** Far more wallets can send a payer note
than a payer offer, and a seller that already talks to its buyers
somewhere, like a bot in a group chat, has a way to reach them that the
buyer can write down. The seller decides which notes it can deliver to, and
refuses the rest before an invoice is made, so a wallet is not sent an
invoice for a secret that the seller cannot send. A buyer that writes a
note the seller can deliver to, but that is not its own, like with a typo,
has still paid, so the seller says what it needs in its invoice error.

**Why is the mark in the invoice request, not in the offer?** A required
record or feature in the offer would stop a wallet that follows BOLT 12
before it asks for an invoice, but every BOLT 12 library would then have to
know the mark to read trade offers at all, and a wallet that does not follow
the rules could still ask. The seller is the one that reads the invoice
request, so it can hold every buyer to the mark.

**Why seal the secret to the payment preimage, not to the buyer's key?**
BOLT 12 gives each invoice request an `invreq_payer_id`, but it is a key that
the buyer can use once and throw away, and a wallet keeps no general way to
use it to open anything. The payment preimage is what every wallet keeps as
the proof that it paid, so the secret can be opened again later from the
invoice and the preimage, by any tool that knows trade secrets. It also ties
learning the secret to the payment: the secret is only readable once the
payment succeeds.

**Why does the seller convert a price in a currency?** BOLT 12 lets the payer
of an offer in a currency choose `invreq_amount`. A seller that accepted
amounts below its own conversion, even by a small margin, would give that
margin to any buyer who asked for the lowest amount that it accepts. So the
seller names the price, by converting it, and refuses requests for less. The
buyer decides whether to pay, so it checks the price at its own rate, and its
margin keeps two honest rates from blocking a sale without letting a seller
overcharge by much.

**Why a salt?** As for the support note in Support Offers, a new salt gives
each seal a key of its own, so a nonce of zeros is never used twice with a
key.

**Why at most 100 bytes?** A secret is in every invoice, which has to fit in
an onion message with its payment paths and the records of its request. 100
bytes is enough for a code, a short note, or a key, and leaves room for the
rest of the invoice.

## Security and Privacy Considerations

**Routing nodes.** A routing node on the path of the payment learns the
payment preimage when the payment settles, but it does not see the invoice,
which went to the buyer in an onion message, so it cannot open the secret.
Whoever has both the invoice and the preimage can open it.

**Every buyer gets a sealed copy.** Each requester gets an invoice with a
secret in it, but only a buyer whose payment is settled learns a preimage
that opens one. The seal is only as strong as the preimage: a seller MUST
NOT use a payment preimage that anyone else could know or guess.

**The length shows.** The sealed secret is as long as the secret, plus 32
bytes, so every requester learns how long the secret in its invoice is.

**What is left.** A buyer cannot tell from the offer how many secrets are
left, or which one its invoice has, and it can only open the secret of an
invoice that it paid.

**A buyer can share the secret.** Once a buyer opens the secret, nothing
stops it from telling anyone, and showing the invoice and preimage lets
others open it too. Selling once means only that the seller is paid once.

**The seller is trusted for the secret.** The invoice is signed by the
`offer_issuer_id`, so the buyer knows who sealed the secret, but nothing
shows that the secret is what the description says, or that the seller did
not sell it elsewhere too.

**Paid back secrets.** A secret that is paid back is in the clear in the
payer note, and the payment to the payer offer is not signed by the seller,
so the buyer can only tell it from other payments by when it arrives, soon
after its own payment, and by its note. bLIP 42 asks wallets to hide the
payer notes of payers that they do not know, so a wallet can be paid the
secret back without showing it. The seller only knows that its payment
succeeded, not that the buyer saw the note, and the buyer has already paid.
Paying back also tells the seller the buyer's offer, which the buyer gives
up the privacy of when it sets `invreq_payer_offer`.

**Held payments.** A payment that the seller holds keeps the buyer's funds,
and the funds of each routing node on the path, locked until the seller
settles it or fails it. The seller SHOULD settle or fail a held payment as
soon as it can.

**Requests.** Each invoice request makes the seller make an invoice and hold
a payment if one arrives, so a seller SHOULD limit how many invoice requests
it answers, and how many of its invoices can be unpaid, like Support Offers
does.

## Test Vectors

### Service Label

The service label of a trade offer with a `service_id` of 16 `0d` bytes:

```
0004b153f0c302010104100d0d0d0d0d0d0d0d0d0d0d0d0d0d0d0d
```

- `00 04 b153f0c3`: `service_type` `2975068355`
- `02 01 01`: `service_version` `1`
- `04 10 ...`: `service_id`

### Trade Offer

A trade offer for regtest of the `offer_issuer_id` of the private key of 32
`06` bytes, priced at 500 cents of USD, that expires at the start of 2100,
with a path to the node of the private key of 32 `05` bytes:

```
lno1qgsqvgnwgcg35z6ee2h3yczraddm72xrfua9uve2rlrm9deu7xyfzrcxqd24x3qgqgqlgzsdgdskkefqd3hkxct5d9hkursy7jr9wqqsnqpk9s9qgmdve6rdm5p583knclrecgsghgxee88jffksgmfp6g0epacr7a4rn5zksm3553pq39lrtym3sds5thfew03esftgkc8cgvadmehqzqh5tcg6tcvj67ll4xsv5ppkqa27nl4uxq5tjwnsnyvutxcrm3zy2uqr9cmfv4gm8ylnvsfme87fhxk98ctxuftde20d97fehndmwcnwehklsmxh6cgvpchces9tq43axz8q2vs5k93pq0cqdgvd2efufm048y0lywnp7qlls0fr06yqaes3slaf7du6q28q4l3m5u266xcqqjc48uxrqgqszpqsp5xs6rgdp5xs6rgdp5xs6rgdp5
```

Its TLV stream:

```
022006226e46111a0b59caaf126043eb5bbf28c34f3a5e332a1fc7b2b73cf188910f
0603555344
080201f4
0a0d43616b65206c6f636174696f6e
0e04f4865700
1098
0362c0a046dacce86ddd0343c6d3c7c79c2208ba0d9c9cf24a6d046d21d21f90
f703f76a39d05686e34a4420897e359371836145dd3973e3982568b60f8433ad
de6e0102f45e11a5e192d7bffa9a0ca04360755e9febc3028b93a709919c59b0
3dc444570032e3696551b393f36413bc9fc9b9ac53e166e256dca9ed2f939bcd
bb7626ecdedf86cd7d610c0e2f8cc0ab0563d308e053214b
162103f006a18d5653c4edf5391ff23a61f03ff83d237e880ee61187fa9f379a028e0a
fe3ba715ad1b0004b153f0c302010104100d0d0d0d0d0d0d0d0d0d0d0d0d0d0d0d
```

- `02 20`: `offer_chains`, regtest
- `06 03 555344`: `offer_currency` `USD`
- `08 02 01f4`: `offer_amount` `500`
- `0a 0d`: `offer_description` `Cake location`
- `0e 04 f4865700`: `offer_absolute_expiry`, the start of 2100
- `10 98`: `offer_paths`, one path of one hop
- `16 21`: `offer_issuer_id`
- `fe3ba715ad 1b`: `offer_service`, the service label above

### Invoice Request Trade Secret

An `invreq_trade_secret` record:

```
fe7741dfb100
```

- `fe7741dfb1 00`: `invreq_trade_secret`, type `2000805809`, empty

### Invoice Trade Secret

The secret `The cake is in the oven` sealed to a payment preimage of 32
`0e` bytes, with a `salt` of 16 `0c` bytes. The payment hash, the
`secret_key`, and the sealed secret are:

```
49cc2209d036c94d6e522c73af1fb6332a22a86b8a7722613864f5616bcaa9e4
8c6c42b9fbf111d355809af82d2166386c7507264b0fb995323461918e1f2352
0c0c0c0c0c0c0c0c0c0c0c0c0c0c0c0cc48f1a71d5fe844ba93a0f7096574cf527ee887ca76144eb7f2bb4f343fef5b09525e0d01c6144
```

As an `invoice_trade_secret` record:

```
feb2dca9af37
0c0c0c0c0c0c0c0c0c0c0c0c0c0c0c0c
c48f1a71d5fe844ba93a0f7096574cf527ee887ca76144eb7f2bb4f343fef5b0
9525e0d01c6144
```

- `feb2dca9af 37`: `invoice_trade_secret`, type `3000805807`, 55 bytes
- The 16 byte `salt`, then the 23 bytes of the sealed secret and its 16 byte
    tag

A buyer that paid with the preimage of 32 `0e` bytes reads the secret
`The cake is in the oven`. A preimage of 32 `0f` bytes cannot open it, and
neither can the preimage of 32 `0e` bytes when a byte of the `salt` is
changed.

The same text sealed with the `tag` `support-note` instead, with the same
preimage and `salt`. A buyer MUST ignore it, since it cannot be opened as a
trade secret:

```
0c0c0c0c0c0c0c0c0c0c0c0c0c0c0c0c12773335dcaf0e818eefd7c385dc906fc50dfa28b8579617249ab860fbf865009ef403f5b5de6f
```

A buyer MUST ignore this value, with a `salt` of 16 `0d` bytes, since with
the preimage of 32 `0e` bytes it opens to the byte `ff`, which is not valid
UTF-8 text:

```
0d0d0d0d0d0d0d0d0d0d0d0d0d0d0d0d5cdf486a29140b77d1845246e86711d08d
```

A buyer MUST ignore this value, of 133 bytes, since a sealed secret is at
most 132 bytes long. It is 101 `61` bytes sealed with a `salt` of 16 `0d`
bytes:

```
0d0d0d0d0d0d0d0d0d0d0d0d0d0d0d0dc2e9c8597d5a6074117c44d65a687a65
31cfa23a66bd8489fdbf50747d8928f1900f34d2c4b721ca4b550e6639cfc1df
64b6e7459b1d78bfe8d9789dd20f42a7ffb8b965af0087287c903c603821e9e5
be6aca5d440142bacf918169acda9b7a9080174304c31d34294a95c5fe51cad7
dac6353671
```
