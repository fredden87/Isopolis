/** newspaper slice contract. SPEC.md section 26. */
import { defineModel } from '@core/bus';

export interface Article {
  headline: string;
  body: string;
  /** Tile to jump to, when the story has a location. */
  tile?: number;
  kind: 'news' | 'opinion' | 'filler';
}
export interface PollRow {
  issue: string;
  /** Share of citizens naming this their top concern, 0..1. */
  share: number;
}
export interface Issue {
  paper: string;
  /** `Mar 2004` */
  date: string;
  articles: Article[];
  /** "What is the city's worst problem?" */
  poll: PollRow[];
  /** Mayor approval, 0..1. */
  approval: number;
}
export const NewspaperModels = { Latest: defineModel<Issue>('newspaper.latest') };
