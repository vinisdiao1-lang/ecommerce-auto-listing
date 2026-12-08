import { ListingStore } from './store.mjs';
const store = new ListingStore('.local/listing.sqlite');
store.close();
