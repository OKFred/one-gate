import { describe, expect, it } from 'vitest';
import { eligiblePeer, readPolicies } from '../policy';

const config = {
  accountId: 3,
  mailAddress: 'reader@fiction.test',
  userId: 4,
  tenantId: null,
  allow: ['partner.test', 'One@Other.test'],
  deny: ['blocked@partner.test', '@other.test'],
};
const load = (options = {}) => readPolicies(JSON.stringify([{ ...config, ...options }]))[0];
const from = (address: string) => 'From: ' + address + '\r\nTo: reader@fiction.test\r\n\r\n';

describe('mail read policy', () => {
  it('defaults to no mailbox, manual only, inbox only and fails closed on ambiguous settings', () => {
    expect(readPolicies(undefined)).toEqual([]);
    expect(load()).toMatchObject({ scheduled: false, includeSent: false });
    expect(() => readPolicies(JSON.stringify([config, config]))).toThrow();
    expect(() => readPolicies('sensitive invalid json')).toThrow(/^Invalid mail read policy$/);
    for (const invalid of [
      { accountId: 0 },
      { tenantId: undefined },
      { userId: -1 },
      { scheduled: 'false' },
      { allow: [], deny: [] },
      { allow: ['*.test'] },
      { deny: ['bad.com,good.com'] },
      { host: 'attacker.test' },
      { denyy: ['@partner.test'] },
      { mailAddress: 'not-an-address' },
    ])
      expect(() => load(invalid)).toThrow();
  });

  it('matches exact mailboxes or exact domains with deny precedence in both directions', () => {
    const peer = 'guest@partner.test';
    expect(
      eligiblePeer(Buffer.from(from('"User, Guest" <GUEST@PARTNER.test>')), 'inbox', load()),
    ).toBe(peer);
    expect(eligiblePeer(Buffer.from(from('one@other.test')), 'inbox', load({ deny: [] }))).toBe(
      'one@other.test',
    );
    expect(
      eligiblePeer(Buffer.from(from('new@elsewhere.test')), 'inbox', load({ allow: [] })),
    ).toBe('new@elsewhere.test');
    const sent = Buffer.from('From: reader@fiction.test\r\nTo: guest@partner.test\r\n\r\n');
    expect(eligiblePeer(sent, 'sent', load())).toBe(peer);
    expect(eligiblePeer(sent, 'inbox', load())).toBeNull();
    expect(eligiblePeer(sent, 'sent', load({ deny: ['@partner.test'] }))).toBeNull();
  });

  it.each([
    from('blocked@partner.test'),
    from('one@other.test'),
    from('guest@sub.partner.test'),
    from('guest@notpartner.test'),
    from('"guest@partner.test" <spoof@wrong.test>'),
    from('first@partner.test, second@partner.test'),
    from('guest@partner.test\r\nFrom: guest@partner.test'),
    from('guest@partner.test\r\nSender: blocked@partner.test'),
    from('guest@partner.test\r\nCc: hidden@fiction.test'),
    from('guest@partner.test\r\nBcc: guest@elsewhere.test'),
    from('guest@partner.test\r\nTo: other@fiction.test'),
    from('guest@partner.test,\r\n blocked@partner.test'),
    from('guest@partner.test').trim(),
  ])('rejects mismatches and ambiguous participants %#', (raw) => {
    expect(eligiblePeer(Buffer.from(raw), 'inbox', load())).toBeNull();
  });

  describe.each(['inbox', 'sent'] as const)('%s peer rules', (folder) => {
    const peer = 'colleague@fiction.test';
    function check(address: string, allow: string[], deny: string[], self = config.mailAddress) {
      const [sender, recipient] = folder === 'sent' ? [self, address] : [address, self];
      const raw = Buffer.from(`From: ${sender}\r\nTo: ${recipient}\r\n\r\n`);
      return eligiblePeer(raw, folder, load({ mailAddress: self, allow, deny, includeSent: true }));
    }

    it('allows a same-domain mailbox by address, domain or an unrelated deny-only rule', () => {
      expect(check(peer, [peer.toUpperCase()], [])).toBe(peer);
      expect(check(peer, ['fiction.test'], [])).toBe(peer);
      expect(check(peer, [], ['blocked@fiction.test'])).toBe(peer);
      expect(check(peer, ['other@fiction.test'], [])).toBeNull();
    });

    it('gives either form of deny priority over an address or domain allow', () => {
      expect(check(peer, [peer], ['@FICTION.TEST'])).toBeNull();
      expect(check(peer, ['@fiction.test'], [peer])).toBeNull();
      expect(check(peer, [peer], [peer])).toBeNull();
      expect(check(peer, [], ['fiction.test'])).toBeNull();
    });

    it('matches parent and subdomains independently of the mailbox domain', () => {
      const sub = 'colleague@sub.fiction.test';
      expect(check(sub, ['sub.fiction.test'], ['fiction.test'])).toBe(sub);
      expect(check(sub, ['fiction.test'], [])).toBeNull();
      expect(check(peer, ['fiction.test'], ['sub.fiction.test'], 'me@sub.fiction.test')).toBe(peer);
    });
  });
});
