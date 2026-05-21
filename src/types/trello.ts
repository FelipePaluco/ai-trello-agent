export interface TrelloAttachment {
  id: string;
  name: string;
  url: string;
  isImage: boolean;
}

export interface TrelloCard {
  id: string;
  name: string;
  desc: string;
  url: string;
  attachments: TrelloAttachment[];
}