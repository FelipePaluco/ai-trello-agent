import { writeFile, mkdir } from "node:fs/promises";
import { dirname } from "node:path";
import { TrelloCard, TrelloAttachment } from "./types/trello";
export type { TrelloCard, TrelloAttachment } from "./types/trello";

export function extractCardId(input: string): string {
  const trimmed = input.trim();
  const urlMatch = trimmed.match(/trello\.com\/c\/([A-Za-z0-9]+)/);
  if (urlMatch) return urlMatch[1];
  return trimmed;
}

export function slugify(title: string): string {
  const ascii = title
    .normalize("NFD")
    .replace(/[̀-ͯ]/g, "")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "");
  const truncated = ascii.slice(0, 50).replace(/-+$/g, "");
  return truncated.length > 0 ? truncated : "card";
}



export class TrelloClient {
  constructor(private key: string, private token: string) {}

  private auth(): string {
    return `key=${this.key}&token=${this.token}`;
  }

  async getCard(idOrUrl: string): Promise<TrelloCard> {
    const id = extractCardId(idOrUrl);
    const url = `https://api.trello.com/1/cards/${id}?attachments=true&${this.auth()}`;
    const res = await fetch(url);
    if (!res.ok) {
      throw new Error(`Trello getCard ${id} failed: ${res.status} ${res.statusText}`);
    }
    const data: any = await res.json();
    const attachments: TrelloAttachment[] = (data.attachments ?? []).map((a: any) => ({
      id: a.id,
      name: a.name ?? a.id,
      url: a.url,
      isImage: Boolean(a.url) && /\.(png|jpe?g|gif|webp|bmp)(\?|$)/i.test(a.url),
    }));
    return { id: data.id, name: data.name, desc: data.desc ?? "", url: data.url, attachments };
  }

  async downloadImage(att: TrelloAttachment, destPath: string): Promise<void> {
    const res = await fetch(att.url, {
      headers: { Authorization: `OAuth oauth_consumer_key="${this.key}", oauth_token="${this.token}"` },
    });
    if (!res.ok) {
      throw new Error(`Attachment download ${att.name} failed: ${res.status}`);
    }
    const buf = Buffer.from(await res.arrayBuffer());
    await mkdir(dirname(destPath), { recursive: true });
    await writeFile(destPath, buf);
  }
}
