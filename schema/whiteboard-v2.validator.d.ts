import type { ValidateFunction } from 'ajv';
import type { ActiveBoard } from '../src/shared/board';

declare const validate: ValidateFunction<ActiveBoard>;
export default validate;
