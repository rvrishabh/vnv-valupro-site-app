import { PermissionsAndroid, Platform } from 'react-native';
import { requestGeoCameraPermissions } from '../src/utils/permissions';

const { CAMERA, ACCESS_FINE_LOCATION } = PermissionsAndroid.PERMISSIONS;
const { GRANTED, DENIED } = PermissionsAndroid.RESULTS;

describe('requestGeoCameraPermissions on Android', () => {
  const originalOS = Platform.OS;

  beforeEach(() => {
    Platform.OS = 'android';
  });

  afterEach(() => {
    Platform.OS = originalOS;
    jest.restoreAllMocks();
  });

  /** Android shows one permission dialog at a time and denies a second request made meanwhile. */
  const mockDialogs = (answers: Record<string, typeof GRANTED | typeof DENIED>) => {
    let open = false;
    return jest.spyOn(PermissionsAndroid, 'request').mockImplementation(async permission => {
      if (open) {
        return DENIED;
      }
      open = true;
      await new Promise<void>(resolve => setTimeout(resolve, 5));
      open = false;
      return answers[permission];
    });
  };

  it('is granted when the user allows both dialogs', async () => {
    const request = mockDialogs({ [CAMERA]: GRANTED, [ACCESS_FINE_LOCATION]: GRANTED });
    await expect(requestGeoCameraPermissions()).resolves.toBe(true);
    expect(request.mock.calls.map(([permission]) => permission)).toEqual([CAMERA, ACCESS_FINE_LOCATION]);
  });

  it.each([
    ['camera', { [CAMERA]: DENIED, [ACCESS_FINE_LOCATION]: GRANTED }],
    ['location', { [CAMERA]: GRANTED, [ACCESS_FINE_LOCATION]: DENIED }],
  ])('is refused when the user denies %s', async (_name, answers) => {
    mockDialogs(answers);
    await expect(requestGeoCameraPermissions()).resolves.toBe(false);
  });
});
