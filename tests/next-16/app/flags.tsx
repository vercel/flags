import { flag } from 'flags';
import * as local from '../flags/sources/local';

export const exampleFlag = flag<boolean>({
  key: 'example-flag',
  source: local,
  decide: () => true,
  defaultValue: false,
});
