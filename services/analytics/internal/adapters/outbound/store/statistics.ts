import type { Database } from '@ott/platform/postgres';
import type { StatisticsReader } from '@analytics/application/ports.js';
import { createStatisticsRepository } from './statistics-repository.js';
import { createTopGroupsReader } from './top-groups-reader.js';
import { createRegistrationsReader } from './statistics-reader.js';
import { createMyActivityReader } from './my-activity-reader.js';
import { createUserActivityReader } from './user-activity-reader.js';
import { createMembershipChurnReader } from './membership-churn-reader.js';

/**
 * The whole `StatisticsReader`, assembled from the three adapters that each
 * own part of it.
 *
 * ### Why there are three, and why this file exists
 *
 * `StatisticsReader` has six methods and release #8 split them across three
 * tickets: #58 took the four figures already in `daily_user_activity` and
 * `daily_reactions`, #59 added `topGroups` with its own rollup table, #60
 * added `registrationsPerDay` by reading `identity.profiles`. Each shipped a
 * working adapter.
 *
 * **Nothing assembled them.** Two of the three declared themselves as the full
 * `StatisticsReader` and stubbed the other methods with an error, so any one
 * of them could be wired in and five endpoints would answer "not implemented"
 * — which is exactly what the deployed stack did on the first attempt, with
 * every unit test green and every architecture rule firing.
 *
 * The three are now typed `Pick<StatisticsReader, …>`, naming only what they
 * implement, so **this composition is what makes the object complete and the
 * compiler is what checks it**. Add a seventh figure and leave it out here,
 * and this file stops compiling; that is the property worth having.
 */
export const createStatisticsReader = (db: Database): StatisticsReader => ({
  ...createStatisticsRepository(db),
  ...createTopGroupsReader(db),
  ...createRegistrationsReader(db),
  ...createMyActivityReader(db),
  ...createUserActivityReader(db),
  ...createMembershipChurnReader(db),
});
