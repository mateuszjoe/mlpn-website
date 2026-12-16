import { createPilotTyperClient } from '../../src/lib/pilotTyperClient';

const client = createPilotTyperClient(process.env.EXPO_PUBLIC_PILOT_TYPER_URL);
export const loadTyper = client.loadTyper;
export const saveTyperPick = client.saveTyperPick;
