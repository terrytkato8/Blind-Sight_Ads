// The console's own rules, imported from its source so the browser and the server run exactly the same code.
export * from '../../../console/src/core/state.js';
export * from '../../../console/src/core/actions.js';
export * from '../../../console/src/core/specs.js';
export * from '../../../console/src/core/xlsx.js';
export * from '../../../console/src/core/rates.js';
export * from '../../../console/src/core/forecast.js';
export * from '../../../console/src/data/types.js';
export {
  accountOf, audit, can, dealTotal, notify, payInvoice, peopleWith, roleOf, sendEmail, settleAch, signEnvelope, declineEnvelope, statementSheet, topUp, sendReport, TODAY,
} from '../../../console/src/ops.js';
export { SLA } from '../../../console/src/data/seed2.js';
export { newId } from '../../../console/src/data/seed.js';
