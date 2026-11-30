import { createServer } from '../server/index.js';
import { accountTests } from '../../game-account/test-suite.mjs';

accountTests('bigarm', createServer);
