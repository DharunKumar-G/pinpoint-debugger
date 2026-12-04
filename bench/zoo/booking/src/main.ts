import { runMain } from '../../kit/src/serve';
import { createApp } from './app';

await runMain('booking', 'Booking', createApp);
