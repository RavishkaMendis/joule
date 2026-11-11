import * as Haptics from 'expo-haptics';
import { selection, success, tap } from '../haptics';

jest.mock('expo-haptics', () => ({
  impactAsync: jest.fn(),
  notificationAsync: jest.fn(),
  selectionAsync: jest.fn(),
  ImpactFeedbackStyle: { Light: 'light' },
  NotificationFeedbackType: { Success: 'success' },
}));

const mocked = Haptics as jest.Mocked<typeof Haptics>;

describe('haptics', () => {
  beforeEach(() => jest.clearAllMocks());

  it('maps each intention to its motor pattern', () => {
    mocked.impactAsync.mockResolvedValue(undefined);
    mocked.notificationAsync.mockResolvedValue(undefined);
    mocked.selectionAsync.mockResolvedValue(undefined);
    tap();
    success();
    selection();
    expect(mocked.impactAsync).toHaveBeenCalledWith('light');
    expect(mocked.notificationAsync).toHaveBeenCalledWith('success');
    expect(mocked.selectionAsync).toHaveBeenCalledTimes(1);
  });

  it('is a safe no-op when the native module rejects', async () => {
    mocked.impactAsync.mockRejectedValue(new Error('unavailable'));
    expect(() => tap()).not.toThrow();
    await Promise.resolve();
  });

  it('is a safe no-op when the native module throws synchronously', () => {
    mocked.selectionAsync.mockImplementation(() => {
      throw new Error('no module');
    });
    mocked.notificationAsync.mockImplementation(() => undefined as unknown as Promise<void>);
    expect(() => selection()).not.toThrow();
    expect(() => success()).not.toThrow();
  });
});
