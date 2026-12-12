import { beforeEach, describe, expect, it, vi } from 'vitest';

const mockRemoveAvatar = vi.fn().mockResolvedValue({ data: [], error: null });
const mockRemoveListing = vi.fn().mockResolvedValue({ data: [], error: null });
const mockRpc = vi.fn().mockResolvedValue({ data: { deleted: true }, error: null });
const mockSignOut = vi.fn().mockResolvedValue({ error: null });

vi.mock('./supabase', () => ({
  requireSupabase: () => ({
    auth: {
      getUser: vi.fn().mockResolvedValue({ data: { user: { id: 'user-123' } } }),
      signOut: mockSignOut,
    },
    from: (table: string) => ({
      select: () => ({
        eq: () =>
          table === 'profiles'
            ? { maybeSingle: async () => ({ data: { avatar_path: 'user-123/avatar.jpg' } }) }
            : Promise.resolve({ data: [{ photo_paths: ['user-123/item1.jpg'] }] }),
      }),
    }),
    storage: {
      from: (bucket: string) => ({
        remove: bucket === 'avatar-photos' ? mockRemoveAvatar : mockRemoveListing,
      }),
    },
    rpc: mockRpc,
  }),
}));

import { deleteMyAccount } from './account';

describe('deleteMyAccount DPDP cleanup', () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it('removes user avatar & listing photos from storage, calls RPC, and signs out globally', async () => {
    await deleteMyAccount();

    expect(mockRemoveAvatar).toHaveBeenCalledWith(['user-123/avatar.jpg']);
    expect(mockRemoveListing).toHaveBeenCalledWith(['user-123/item1.jpg']);
    expect(mockRpc).toHaveBeenCalledWith('delete_my_account');
    expect(mockSignOut).toHaveBeenCalledWith({ scope: 'global' });
  });
});
