import {Resolver} from 'node:dns/promises';
import {request} from 'node:https';
import {BlockList, isIP} from 'node:net';
import {campaignFileLimit, campaignLinkSchema, type CampaignContent} from './campaign-direction.ts';

const blocked = new BlockList();
for (const [network, bits] of [
  ['0.0.0.0', 8], ['10.0.0.0', 8], ['100.64.0.0', 10], ['127.0.0.0', 8],
  ['169.254.0.0', 16], ['172.16.0.0', 12], ['192.0.0.0', 24], ['192.0.2.0', 24],
  ['192.88.99.0', 24], ['192.168.0.0', 16], ['198.18.0.0', 15], ['198.51.100.0', 24],
  ['203.0.113.0', 24], ['224.0.0.0', 4], ['240.0.0.0', 4],
] as const) blocked.addSubnet(network, bits);

function referenceContent(bytes: Buffer, mime: string): CampaignContent | null {
  if (mime === 'image/png' && bytes.subarray(0, 8).equals(Buffer.from([137,80,78,71,13,10,26,10])) ||
      mime === 'image/jpeg' && bytes.subarray(0, 3).equals(Buffer.from([255,216,255]))) {
    return {kind: 'image', image: {mime: mime === 'image/png' ? 'image/png' : 'image/jpeg', data: bytes.toString('base64')}};
  }
  if (!['text/html', 'text/plain', 'text/markdown'].includes(mime)) return null;
  let text = new TextDecoder('utf-8', {fatal: true}).decode(bytes);
  if (mime === 'text/html') text = text.replace(/<!--[\s\S]*?-->/g, '').replace(/<(script|style|template|noscript)\b[^>]*>[\s\S]*?<\/\1\s*>/gi, '').replace(/<[^>]*>/g, ' ');
  text = text.replace(/\s+/g, ' ').trim().slice(0, 8000);
  return text ? {kind: 'text', text} : null;
}

export async function readCampaignReference(value: string): Promise<CampaignContent | null> {
  const url = new URL(campaignLinkSchema.parse(value));
  if (isIP(url.hostname) || !url.hostname.includes('.') || url.hostname.endsWith('.localhost')) return null;
  try {
    const resolver = new Resolver({timeout: 1200, tries: 1});
    const addresses = await resolver.resolve4(url.hostname);
    if (!addresses.length || addresses.some(address => blocked.check(address))) return null;
    return await new Promise<CampaignContent | null>((resolve, reject) => {
      const call = request(url, {
        family: 4, lookup: (_host, _options, callback) => callback(null, addresses[0], 4),
        agent: false, signal: AbortSignal.timeout(4500),
        headers: {accept: 'text/html,text/plain,text/markdown,image/png,image/jpeg', 'accept-encoding': 'identity'},
      }, async response => {
        try {
          if (response.statusCode !== 200 || response.headers['content-encoding'] &&
              response.headers['content-encoding'] !== 'identity') {
            response.destroy(); resolve(null); return;
          }
          const chunks: Buffer[] = [];
          let size = 0;
          for await (const chunk of response) {
            const bytes = Buffer.from(chunk);
            size += bytes.length;
            if (size > campaignFileLimit) throw Error('campaign_reference_too_large');
            chunks.push(bytes);
          }
          resolve(referenceContent(Buffer.concat(chunks), response.headers['content-type']?.split(';')[0].toLowerCase() ?? ''));
        } catch (error) { call.destroy(); reject(error); }
      });
      call.on('error', reject).end();
    });
  } catch { return null; }
}
