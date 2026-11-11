// ═══════════════════════════════════════════════════════════════════════
// imagePrep — the resize arithmetic (pure) and the order of native calls
// (against a fake expo-image-manipulator, since the real one is native).
// ═══════════════════════════════════════════════════════════════════════

const mockCalls: string[] = [];
let mockDecoded = { width: 3000, height: 4000 };
let mockSaveBase64: string | undefined = 'JPEGBASE64';
let mockRenderFails = false;

type MockCtx = { crop: jest.Mock; resize: jest.Mock; renderAsync: jest.Mock; release: jest.Mock };

function mockMakeContext(): MockCtx {
  const ctx: MockCtx = {
    crop: jest.fn((rect: unknown) => {
      mockCalls.push(`crop:${JSON.stringify(rect)}`);
      return ctx;
    }),
    resize: jest.fn((size: unknown) => {
      mockCalls.push(`resize:${JSON.stringify(size)}`);
      return ctx;
    }),
    renderAsync: jest.fn(async () => {
      if (mockRenderFails) throw new Error('decode failed');
      return {
        ...mockDecoded,
        saveAsync: jest.fn(async (opts: unknown) => {
          mockCalls.push(`save:${JSON.stringify(opts)}`);
          return { uri: 'file:///out.jpg', base64: mockSaveBase64, width: 10, height: 20 };
        }),
        release: jest.fn(),
      };
    }),
    release: jest.fn(),
  };
  return ctx;
}

jest.mock('expo-image-manipulator', () => ({
  ImageManipulator: { manipulate: jest.fn(() => mockMakeContext()) },
  SaveFormat: { JPEG: 'jpeg', PNG: 'png' },
}));

import { AI_IMAGE_MAX_EDGE, computeResizeTarget, downsizedBase64, prepareImageForAi } from '../imagePrep';
import { placeGuideInPreview } from '../../scanGuide';

beforeEach(() => {
  mockCalls.length = 0;
  mockDecoded = { width: 3000, height: 4000 };
  mockSaveBase64 = 'JPEGBASE64';
  mockRenderFails = false;
});

describe('computeResizeTarget', () => {
  it('scales the longer edge down to the cap, keeping aspect ratio', () => {
    expect(computeResizeTarget(4000, 3000)).toEqual({ width: AI_IMAGE_MAX_EDGE, height: 960 });
    expect(computeResizeTarget(3000, 4000)).toEqual({ width: 960, height: AI_IMAGE_MAX_EDGE });
  });
  it('never upscales', () => {
    expect(computeResizeTarget(800, 600)).toBeNull();
    expect(computeResizeTarget(AI_IMAGE_MAX_EDGE, 100)).toBeNull();
  });
  it('returns null for nonsense instead of throwing', () => {
    expect(computeResizeTarget(0, 100)).toBeNull();
    expect(computeResizeTarget(Number.NaN, 100)).toBeNull();
    expect(computeResizeTarget(100, 100, 0)).toBeNull();
  });
  it('never produces a zero-pixel side for an extreme aspect ratio', () => {
    const t = computeResizeTarget(20000, 3);
    expect(t?.height).toBeGreaterThanOrEqual(1);
  });
});

describe('prepareImageForAi', () => {
  it('downsizes and encodes a plain photo as JPEG 0.7 base64', async () => {
    const out = await prepareImageForAi('file:///p.jpg');
    expect(out).toMatchObject({ base64: 'JPEGBASE64', mimeType: 'image/jpeg', cropped: false });
    expect(mockCalls[0]).toBe(`resize:${JSON.stringify({ width: 960, height: 1280 })}`);
    expect(mockCalls[1]).toBe(`save:${JSON.stringify({ format: 'jpeg', compress: 0.7, base64: true })}`);
  });

  it('does not resize an image that is already small', async () => {
    mockDecoded = { width: 800, height: 600 };
    await prepareImageForAi('file:///p.jpg');
    expect(mockCalls.some((c) => c.startsWith('resize'))).toBe(false);
  });

  it('crops to the guide BEFORE resizing, using the decoded image size', async () => {
    const guide = placeGuideInPreview(411, 891, { width: 280, height: 420 });
    const out = await prepareImageForAi('file:///label.jpg', { guide });
    expect(out.cropped).toBe(true);
    expect(mockCalls[0].startsWith('crop:')).toBe(true);
    expect(mockCalls[1].startsWith('resize:')).toBe(true);
  });

  it('falls back to the full frame (still downsized) when the mapping is impossible', async () => {
    mockDecoded = { width: 4000, height: 3000 }; // landscape photo, portrait preview
    const guide = placeGuideInPreview(411, 891, { width: 280, height: 420 });
    const out = await prepareImageForAi('file:///label.jpg', { guide });
    expect(out.cropped).toBe(false);
    expect(mockCalls.some((c) => c.startsWith('crop'))).toBe(false);
    expect(mockCalls.some((c) => c.startsWith('resize'))).toBe(true);
  });

  it('throws when the manipulator hands back no base64', async () => {
    mockSaveBase64 = undefined;
    await expect(prepareImageForAi('file:///p.jpg')).rejects.toThrow('no base64');
  });
});

describe('downsizedBase64', () => {
  it('returns the manipulated bytes', async () => {
    await expect(downsizedBase64('file:///p.jpg', 'RAW')).resolves.toBe('JPEGBASE64');
  });
  it('falls back to the supplied raw base64 if the manipulator fails', async () => {
    mockRenderFails = true;
    await expect(downsizedBase64('file:///p.jpg', 'RAW')).resolves.toBe('RAW');
  });
  it('throws if it fails and there is nothing to fall back to', async () => {
    mockRenderFails = true;
    await expect(downsizedBase64('file:///p.jpg')).rejects.toThrow('decode failed');
  });
});
