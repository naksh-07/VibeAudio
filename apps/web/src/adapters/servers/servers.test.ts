import { describe, expect, it } from 'vitest';
import { mapAbsItemToSummary } from './abs-client.ts';
import { parseOpds1Xml, parseOpds2Json } from './opds-client.ts';
import { parseWebDavMultistatusXml } from './webdav-client.ts';
import { isValidServerUrl } from '../sync-client.ts';

describe('Phase 3 self-hosted server clients & security guards', () => {
  it('enforces HTTPS by default and private-LAN-only when allowLanHttp=true', () => {
    expect(isValidServerUrl('https://books.example.com')).toBe(true);
    expect(isValidServerUrl('http://books.example.com')).toBe(false);
    expect(isValidServerUrl('http://books.example.com', true)).toBe(false); // public HTTP still blocked!
    expect(isValidServerUrl('http://192.168.1.50:13378', false)).toBe(false);
    expect(isValidServerUrl('http://192.168.1.50:13378', true)).toBe(true);
    expect(isValidServerUrl('http://10.0.0.5:8080', true)).toBe(true);
    expect(isValidServerUrl('http://nas.local:13378', true)).toBe(true);
  });

  it('maps Audiobookshelf library item cleanly', () => {
    const mapped = mapAbsItemToSummary('https://abs.example.com/', {
      id: 'li_123',
      media: {
        duration: 3600,
        metadata: { title: 'Dune', authorName: 'Frank Herbert', narratorName: 'Scott Brick' }
      }
    });
    expect(mapped).toEqual({
      id: 'li_123',
      title: 'Dune',
      author: 'Frank Herbert',
      narrator: 'Scott Brick',
      durationSec: 3600,
      coverUrl: 'https://abs.example.com/api/items/li_123/cover',
      updatedAt: undefined
    });
  });

  it('parses OPDS 1.2 Atom XML & OPDS 2.0 JSON catalogs', () => {
    const opds2 = parseOpds2Json(
      {
        publications: [
          {
            metadata: { identifier: 'p1', title: 'Godan', author: [{ name: 'Munshi Premchand' }] },
            images: [{ href: '/covers/godan.jpg' }],
            links: [{ href: '/audio/godan.m4b', rel: 'http://opds-spec.org/acquisition', type: 'audio/mp4' }]
          }
        ]
      },
      'https://opds.example.com/catalog.json'
    );
    expect(opds2).toHaveLength(1);
    expect(opds2[0].author).toBe('Munshi Premchand');
    expect(opds2[0].downloadUrl).toBe('https://opds.example.com/audio/godan.m4b');

    const xml = `<feed xmlns="http://www.w3.org/2005/Atom"><entry><id>e1</id><title>Meditations</title><author><name>Marcus</name></author><link rel="http://opds-spec.org/acquisition" type="audio/mpeg" href="/m.mp3"/><link rel="http://opds-spec.org/acquisition" type="audio/mpeg" href="javascript:alert(1)"/></entry></feed>`;
    const opds1 = parseOpds1Xml(xml, 'https://opds.example.com/feed.xml');
    expect(opds1[0].title).toBe('Meditations');
    expect(opds1[0].downloadUrl).toBe('https://opds.example.com/m.mp3');

    const nsXml = `<atom:feed xmlns:atom="http://www.w3.org/2005/Atom"><atom:entry><atom:id>e2</atom:id><atom:title>Dune</atom:title><atom:link rel="http://opds-spec.org/acquisition" href="javascript:evil()"/></atom:entry></atom:feed>`;
    const nsParsed = parseOpds1Xml(nsXml, 'https://opds.example.com/feed.xml');
    expect(nsParsed[0].title).toBe('Dune');
    expect(nsParsed[0].downloadUrl).toBeUndefined();
  });

  it('parses WebDAV PROPFIND multistatus XML under happy-dom', () => {
    const xml = `<D:multistatus xmlns:D="DAV:">
      <D:response><D:href>/books/Dune.m4b</D:href><D:propstat><D:prop><D:getcontentlength>9000</D:getcontentlength></D:prop></D:propstat></D:response>
      <D:response><D:href>/books/Hindi/</D:href><D:propstat><D:prop><D:resourcetype><D:collection/></D:resourcetype></D:prop></D:propstat></D:response>
    </D:multistatus>`;
    const entries = parseWebDavMultistatusXml(xml);
    expect(entries).toHaveLength(2);
    expect(entries[0].isDirectory).toBe(false);
    expect(entries[0].contentLength).toBe(9000);
    expect(entries[1].isDirectory).toBe(true);
    expect(entries[1].name).toBe('Hindi');
  });
});
