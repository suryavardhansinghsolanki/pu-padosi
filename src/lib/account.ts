import { requireSupabase } from './supabase';

/**
 * Removes user-owned uploaded photos from Storage before calling `delete_my_account()`,
 * because the server RPC revokes sessions and anonymises the profile immediately.
 */
export async function deleteMyAccount(): Promise<void> {
  const client = requireSupabase();
  const {
    data: { user },
  } = await client.auth.getUser();

  if (user) {
    const [{ data: profileRow }, { data: listingRows }] = await Promise.all([
      client.from('profiles').select('avatar_path').eq('id', user.id).maybeSingle(),
      client.from('listings').select('photo_paths').eq('owner_id', user.id),
    ]);

    const avatarPath = (profileRow as { avatar_path?: string | null } | null)?.avatar_path;
    if (avatarPath) {
      await client.storage.from('avatar-photos').remove([avatarPath]).catch(() => {});
    }

    const listingPaths = ((listingRows ?? []) as Array<{ photo_paths?: string[] }>).flatMap(
      (r) => r.photo_paths ?? [],
    );
    if (listingPaths.length > 0) {
      await client.storage.from('listing-photos').remove(listingPaths).catch(() => {});
    }
  }

  const { error } = await client.rpc('delete_my_account');
  if (error) throw new Error(error.message);

  await client.auth.signOut({ scope: 'global' }).catch(() => {});
}
