const {BlockList} = require('net');
const {isIP} = require('net');

const networks = require('./private_networks');

const bracketed = /^\[([^\]]+)\](?::(\d+))?$/;
const families = {4: 'ipv4', 6: 'ipv6'};
const isOnion = host => /^[a-z2-7]{56}\.onion$/i.test(host);
const isPort = n => n === undefined || (Number(n) > 0 && Number(n) < 65536);
const {keys} = Object;
const plain = /^([^:]+)(?::(\d+))?$/;
const privateNetworks = new BlockList();

// Private, local, and reserved networks are not public
keys(networks).forEach(family => {
  return networks[family].forEach(([net, bits]) => {
    return privateNetworks.addSubnet(net, bits, family);
  });
});

/** Determine if a socket is a public address that can be connected to

  A socket is an IP address or a Tor v3 onion address, with an optional
  port. Host names are not public sockets, as a name can resolve to any IP.

  {
    socket: <Host Network Address And Optional Port String>
  }

  @returns
  {
    is_public: <Socket Is On A Public Network Bool>
  }
*/
module.exports = ({socket}) => {
  // An IPv6 address with a port is in brackets, and can be without a port
  const isBare = !!isIP(socket);
  const match = bracketed.exec(socket) || plain.exec(socket) || [];

  const [, matchedHost, port] = match;

  const host = isBare ? socket : matchedHost;

  // Exit early when the socket is not a host and a port
  if (!host || !isPort(isBare ? undefined : port)) {
    return {is_public: false};
  }

  // Exit early when the host is a hidden service
  if (isOnion(host)) {
    return {is_public: true};
  }

  const family = families[isIP(host)];

  // Exit early when the host is not an IP address
  if (!family) {
    return {is_public: false};
  }

  return {is_public: !privateNetworks.check(host, family)};
};
