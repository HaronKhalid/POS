import '@testing-library/jest-dom/vitest';
import { cleanup, configure } from '@testing-library/react';
import { afterEach } from 'vitest';

// The first render of a test file can be slow on CI/Windows; give async queries room.
configure({ asyncUtilTimeout: 5000 });

afterEach(() => cleanup());
