const {deepStrictEqual} = require('node:assert/strict');
const {test} = require('node:test');

const method = require('./../../services/is_public_socket');

const onion = `${'abcdefghijklmnopqrstuvwxyz234567'.repeat(2).slice(8)}.onion`;

const tests = [
  ['1.2.3.4:9735', true, 'A public IPv4 address with a port'],
  ['1.2.3.4', true, 'A public IPv4 address'],
  ['[2001:4860::1]:9735', true, 'A public IPv6 address with a port'],
  ['2001:4860::1', true, 'A public IPv6 address'],
  [`${onion}:9735`, true, 'An onion address'],
  ['172.32.0.1', true, 'An address after a private network'],
  ['127.0.0.1:80', false, 'A loopback address'],
  ['10.0.0.1', false, 'A private network address'],
  ['172.31.0.1', false, 'Another private network address'],
  ['192.168.1.1:9735', false, 'A home network address'],
  ['169.254.169.254:80', false, 'A link local address'],
  ['240.0.0.1', false, 'A reserved address'],
  ['[::1]:9735', false, 'An IPv6 loopback address'],
  ['fd00::1', false, 'An IPv6 private network address'],
  ['fe80::1', false, 'An IPv6 link local address'],
  ['::ffff:10.0.0.1', false, 'A private IPv4 address mapped into IPv6'],
  ['64:ff9b::7f00:1', false, 'An IPv4 address translated into IPv6'],
  ['example.com:9735', false, 'A host name'],
  ['localhost', false, 'A local host name'],
  ['2130706433', false, 'An IPv4 address as a number'],
  ['1.2.3.4:99999', false, 'A port that is too high'],
  ['1.2.3.4:0', false, 'A zero port'],
  ['1.2.3.4:9735/path', false, 'More than a host and a port'],
  ['', false, 'No socket'],
]
.map(([socket, isPublic, description]) => ({
  description,
  args: {socket},
  expected: {is_public: isPublic},
}));

tests.forEach(({args, description, expected}) => {
  test(description, () => {
    const res = method(args);

    deepStrictEqual(res, expected, 'Got expected result');
  });
});
