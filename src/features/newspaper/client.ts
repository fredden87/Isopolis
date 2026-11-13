import type { ClientCore } from '@core/client';
import { h, pct } from '@core/ui';
import { MOTTOS } from './config';
import { NewspaperModels, type Article, type Issue } from './contracts';

const CSS = `
.np { background: #f2ead6; color: #2a241b; border-radius: 3px; padding: 12px 14px 14px; font-family: Georgia, 'Times New Roman', serif; box-shadow: inset 0 0 0 1px #d8ccb0; }
.np-mast { text-align: center; border-bottom: 3px double #2a241b; padding-bottom: 6px; }
.np-name { font: 700 28px/1.05 'Old English Text MT', 'UnifrakturMaguntia', Georgia, serif; letter-spacing: .5px; }
.np-motto { font-style: italic; font-size: 11px; color: #5d5240; margin-top: 2px; }
.np-dateline { display: flex; justify-content: space-between; font: 11px var(--iso-mono); color: #4a4031; border-bottom: 1px solid #2a241b; padding: 3px 0; margin-bottom: 10px; }
.np-cols { display: grid; grid-template-columns: 1fr 170px; gap: 14px; }
.np-art { margin-bottom: 11px; }
.np-art h3 { margin: 0 0 3px; font-size: 15px; line-height: 1.2; }
.np-art.lead h3 { font-size: 21px; text-transform: none; }
.np-art p { margin: 0; font-size: 12.5px; line-height: 1.42; text-align: justify; hyphens: auto; }
.np-art.opinion { border-top: 1px solid #b9ac8e; padding-top: 7px; }
.np-art.opinion h3::before { content: 'Opinion · '; font-style: italic; font-weight: normal; color: #7a2e22; }
.np-art.filler { border-top: 1px dashed #b9ac8e; padding-top: 7px; }
.np-art.filler h3 { font-size: 13px; font-style: italic; }
.np-jump { display: inline-block; margin-top: 4px; font: 11px var(--iso-mono); color: #7a2e22; cursor: pointer; border-bottom: 1px dotted #7a2e22; }
.np-jump:hover { color: #b03a2b; }
.np-side h4 { margin: 0 0 6px; font: 700 11px var(--iso-mono); letter-spacing: 1px; text-transform: uppercase; border-bottom: 1px solid #2a241b; padding-bottom: 3px; }
.np-poll { margin-bottom: 5px; font-size: 11.5px; }
.np-poll .bar { height: 7px; background: #e0d5bb; border: 1px solid #b9ac8e; margin-top: 1px; }
.np-poll .bar > div { height: 100%; background: #6e3b2a; }
.np-approval { font: 700 26px Georgia, serif; text-align: center; margin: 6px 0 0; }
.np-approval-note { text-align: center; font-size: 11px; font-style: italic; color: #5d5240; margin-bottom: 12px; }
.np-empty { color: #5d5240; font-style: italic; }
`;

function approvalNote(a: number): string {
  if (a >= 0.8) return 'Residents are, by local standards, delighted.';
  if (a >= 0.6) return 'Broadly content, with the usual letters.';
  if (a >= 0.4) return 'Grumbling can be heard from most porches.';
  if (a >= 0.2) return 'Effigies are being discussed.';
  return 'The effigies have been built.';
}

/** Registers the client part of the newspaper slice: the Newspaper window (SPEC 26). */
export function registerClient(client: ClientCore): void {
  const { ui, sim, render } = client;
  ui.addStyles('newspaper', CSS);

  ui.windows.register({
    id: 'newspaper',
    title: 'Newspaper',
    width: 600,
    height: 540,
    order: 70,
    render: (body, win) => {
      const paper = h('div', { class: 'np' });
      body.append(paper);
      const article = (a: Article, lead: boolean): HTMLElement => {
        const el = h('div', { class: `np-art ${a.kind}${lead ? ' lead' : ''}` }, h('h3', null, a.headline), h('p', null, a.body));
        if (a.tile !== undefined) {
          const tile = a.tile;
          el.append(
            h(
              'span',
              {
                class: 'np-jump',
                title: 'Move the camera to the scene',
                onclick: () => {
                  render.focusTile(tile);
                  client.audio.play('click');
                },
              },
              '→ See the scene',
            ),
          );
          el.style.cursor = 'pointer';
          el.title = 'Click to jump to the location';
          el.addEventListener('click', (ev) => {
            if ((ev.target as HTMLElement).classList.contains('np-jump')) return;
            render.focusTile(tile);
          });
        }
        return el;
      };
      const draw = (issue: Issue): void => {
        const news = issue.articles.filter((a) => a.kind === 'news');
        const rest = issue.articles.filter((a) => a.kind !== 'news');
        const poll = [...issue.poll].sort((a, b) => b.share - a.share);
        paper.replaceChildren(
          h('div', { class: 'np-mast' }, h('div', { class: 'np-name' }, issue.paper), h('div', { class: 'np-motto' }, MOTTOS[issue.paper] ?? '')),
          h('div', { class: 'np-dateline' }, h('span', null, sim.state.name), h('span', null, issue.date), h('span', null, 'Price: ¤1')),
          h(
            'div',
            { class: 'np-cols' },
            h('div', null, ...news.map((a, k) => article(a, k === 0)), ...rest.map((a) => article(a, false))),
            h(
              'div',
              { class: 'np-side' },
              h('h4', null, 'Mayor’s approval'),
              h('div', { class: 'np-approval' }, pct(issue.approval)),
              h('div', { class: 'np-approval-note' }, approvalNote(issue.approval)),
              h('h4', null, 'Our poll: the worst problem'),
              ...poll.map((p) => h('div', { class: 'np-poll' }, h('div', { style: 'display:flex;justify-content:space-between' }, h('span', null, p.issue), h('b', null, pct(p.share))), h('div', { class: 'bar' }, h('div', { style: `width:${Math.round(p.share * 100)}%` })))),
            ),
          ),
        );
      };
      paper.append(h('p', { class: 'np-empty' }, 'The presses are warming up. The first issue appears at the end of the month.'));
      return sim.models.on(NewspaperModels.Latest, (issue) => {
        draw(issue);
        win.setTitle(`Newspaper · ${issue.date}`);
      });
    },
  });
}
