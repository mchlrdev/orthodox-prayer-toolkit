import type { ErrorObject } from "ajv";

/** Compiled from schema/prayer.schema.json; see scripts/gen-validator.mjs. */
export declare const validate: {
  (data: unknown): boolean;
  errors?: ErrorObject[] | null;
};
export default validate;
