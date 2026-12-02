/**
 * Fake Secrets Manager reader (D-29). Implements the panel's `SecretReader`
 * interface with an in-memory map, a call recorder, and a failure switch, so
 * key-cache behaviour is observable without AWS.
 */

import type { SecretReader } from "@/lib/aws/secrets";

export interface SecretsFake extends SecretReader {
  /** Every secret id read, in order. */
  calls: string[];
  /** When set, every read rejects with this error. */
  failWith: Error | null;
}

export function createSecretsFake(values: Record<string, string>): SecretsFake {
  const fake: SecretsFake = {
    calls: [],
    failWith: null,
    async getSecretString(secretId: string): Promise<string> {
      fake.calls.push(secretId);
      if (fake.failWith) throw fake.failWith;
      const value = values[secretId];
      if (value === undefined) {
        const err = new Error("ResourceNotFoundException");
        err.name = "ResourceNotFoundException";
        throw err;
      }
      return value;
    },
  };
  return fake;
}
