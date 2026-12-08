import type { ValidateFunction } from 'ajv';
import type { Board } from '../src/shared/board';

declare const validate: ValidateFunction<Board>;
export default validate;
