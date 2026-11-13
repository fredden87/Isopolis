import type { ClientCore } from '@core/client';
import { h, type DialogHandle } from '@core/ui';
import { PORT_STRUCTURES } from './config';
import { PORT_DEFS, PortsCommands, PortsModels } from './contracts';
import { registerCraft } from './render/craft';
import { registerPortModels } from './render/models';

const ICONS = {
  ports: '<path d="M12 3v14"/><path d="M8 7h8"/><path d="M4 13c0 4 3.6 7 8 7s8-3 8-7"/><path d="M2 13h4M18 13h4"/>',
  seaport: '<path d="M3 17h18l-2 4H5z"/><path d="M6 17V9h5v8"/><path d="M14 17V5"/><path d="M14 5h6"/><path d="M19 5v5"/>',
  airport: '<path d="M2 14l20-6-2-2-7 2-5-5-2 1 3 5-5 2-2-2-1 1 2 4z"/><path d="M4 21h16"/>',
};

/** Registers the client part (rendering, tools, windows) of the ports slice. */
export function registerClient(client: ClientCore): void {
  const { ui, world, sim } = client;
  world.defs.define(PORT_STRUCTURES);
  registerPortModels(client);
  registerCraft(client);

  ui.toolbar.addGroup({ id: 'ports', label: 'Ports', icon: ICONS.ports, order: 220 });
  client.addStructureTool('ports', PORT_DEFS.seaport, { icon: ICONS.seaport, order: 0 });
  client.addStructureTool('ports', PORT_DEFS.airport, { icon: ICONS.airport, order: 10 });

  // The military base offer (SPEC 21): a modal that waits for the mayor's answer.
  let dialog: DialogHandle | null = null;
  let answering = false;
  const answer = (accept: boolean): void => {
    answering = true;
    void client.run(PortsCommands.AnswerBaseOffer, { accept }, { sound: accept ? 'place' : 'click' }).then((r) => {
      answering = false;
      if (r.ok && accept) ui.toast(r.data.placed ? 'The military base is under construction.' : 'No suitable site was found for the base.', r.data.placed ? 'good' : 'warn');
    });
  };
  sim.models.on(PortsModels.State, (s) => {
    if (s.baseOfferPending && !dialog && !answering) {
      dialog = ui.dialogs.modal({
        title: 'An offer from the military',
        width: 420,
        dismissable: false,
        body: [
          h('p', null, 'The armed forces want to open a base in our growing city. It would bring 600 jobs and busier shops, but also some crime, and the site could never be bulldozed.'),
          h('p', { class: 'iso-muted' }, 'A naval yard is built on the waterfront when there is room; otherwise an army base takes the largest open stretch of level land.'),
        ],
        buttons: [
          { label: 'Decline', action: () => answer(false) },
          { label: 'Accept', primary: true, action: () => answer(true) },
        ],
        onClose: () => {
          dialog = null;
        },
      });
    } else if (!s.baseOfferPending && dialog) {
      dialog.close();
    }
  });
  sim.onSnapshot(() => {
    if (dialog && !sim.models.get(PortsModels.State)?.baseOfferPending) dialog.close();
  });
}
