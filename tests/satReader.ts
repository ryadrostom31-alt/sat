/**
 * Réexporte le validateur indépendant ACIS SAT du cœur métier pour la suite de tests.
 */

export {
  readAndValidateSat,
  type ParsedSatRecord,
  type SatValidationResult,
} from '../src/core/sat/validator.ts';
