import { runMain } from '../../kit/src/serve';
import { createApp } from './app';

await runMain('polls', 'Polls', createApp);
