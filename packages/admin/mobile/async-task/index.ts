import encapsulation from '@hodor/core/middleware/encapsulation';
import service from './service';
import { BusinessKey } from '@hodor/core/types/business';

function createApp() {
  return encapsulation(
    {
      list: service.list,
      dispatch: service.dispatch,
      get: service.get,
      callback: service.callback,
      state: service.state,
      cancel: service.cancel,
      watch: service.watch,
      replay: service.replay,
      erase: service.erase,
    },
    'admin.mobile.async_task' satisfies BusinessKey,
  );
}

export default createApp;
