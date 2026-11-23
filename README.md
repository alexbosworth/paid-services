# Lightning Network Paid Services

Paid service APIs that use KeySend as an interface.

## Default Services

### ping

This service delivers a pong message response

### schema

This service responds with metadata about a service

### services

This service delivers a list of available services

## Request Limits

A request is paid for with a push payment, and the response is paid back
out of it. 5 tokens of each request are kept: a request that would leave
less is not served and gets no response.

No more than 10 requests are served at once, and no more than 60 in an hour.
A request over a limit is answered with a failure, and gets no response when
10 requests are already being answered with one.

```
# Change the number of requests served in an hour
PAID_SERVICES_MAX_REQUESTS_PER_HOUR=60
```

## Extended Services

Other services can be configured and enabled using their relevant environment variables.

### `activity`

Return high level information about node routing activity.

To enable this service, specify activity to share.

```
# Share the fees earned
PAID_SERVICES_ACTIVITY_FEES=1

# Share the forwarding total
PAID_SERVICES_ACTIVITY_VOLUME=1
```

### `connect`

Initiate a connection to a node to peer with them

```
# Enable connect service
PAID_SERVICES_CONNECT=1
```

A request can give a socket to connect to: a public IP address or a Tor v3
onion address, with an optional port. Host names and addresses on private or
local networks are refused.

### `inbox`

Deliver a short message via SMS or email.

To enable this service, configure the environment for sending messages:

```
# Use Postmark email for your inbox
PAID_SERVICES_INBOX_EMAIL_FROM="email to send from"
PAID_SERVICES_INBOX_EMAIL_TO="email to send to"
PAID_SERVICES_INBOX_POSTMARK_API_KEY="postmark API key"

# Use Twilio SMS for your inbox
PAID_SERVICES_INBOX_SMS_FROM_NUMBER="Number to send from"
PAID_SERVICES_INBOX_SMS_TO_NUMBER="Number to send to"
PAID_SERVICES_INBOX_TWILIO_ACCOUNT_SID="Twilio account id"
PAID_SERVICES_INBOX_TWILIO_AUTH_TOKEN="Twilio account id"

PAID_SERVICES_INBOX_PRICE="optional sats price to charge for inbox message"
```

### `invoice`

Request a signed BOLT 11 encoded payment request

```
# Enable invoice service
PAID_SERVICES_INVOICE=1
```

### `network`

Reference other nodes that offer paid services:

```
PAID_SERVICES_NETWORK_NODES="comma separated node public keys"
```

### `profile`

Return a short profile description of your node.

To enable this service, set the profile of your node:

```
PAID_SERVICES_PROFILE_FOR_NODE="detail text about this node"
PAID_SERVICES_PROFILE_URLS="URL\nOTHER_URL" (separate multiple with newlines)
```
