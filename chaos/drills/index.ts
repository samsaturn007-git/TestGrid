import type { AnyDrill } from '../src/drill.ts';
import { d01 } from './d01-worker-kill-claimed.ts';
import { d02 } from './d02-worker-kill-running.ts';
import { d03 } from './d03-duplicate-delivery.ts';
import { d04 } from './d04-complete-before-ack-crash.ts';
import { d05 } from './d05-broker-restart.ts';
import { d06 } from './d06-api-restart.ts';
import { d07 } from './d07-zombie-worker.ts';
import { d08 } from './d08-artifact-store-down.ts';
import { d09 } from './d09-postgres-restart.ts';
import { d10 } from './d10-browser-launch-failure.ts';

/** The drill catalogue (PRD-10 FR-2), in order. */
export const DRILLS: AnyDrill[] = [d01, d02, d03, d04, d05, d06, d07, d08, d09, d10];
