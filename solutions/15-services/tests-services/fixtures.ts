// tests-services/fixtures.ts
import { test as base } from '@e2e-dev/web';
import type config from '../e2e.services.config';

export const test = base.extend<{}, {}, typeof config>({});
