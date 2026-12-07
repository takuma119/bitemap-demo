/**
 * Safety contacts (`rules.md` §5): up to `SAFETY_CONTACTS_MAX` phone numbers
 * that receive a safety message later (D12). Phones normalise to E.164 on the
 * way in and out, and a contact is visible only to its owner.
 */
import { SAFETY_CONTACTS_MAX, SAFETY_ERRORS } from '@bitemap/shared';
import { afterAll, describe, expect, it } from 'vitest';

import { addUser, closeFixtures, makeServer } from './chat.fixture';

afterAll(closeFixtures);

describe('safety.contacts', () => {
  it('normalises phones to E.164 on the way in and out', async () => {
    const server = makeServer();
    const owner = server.caller(addUser(server.h, '我'));

    const added = await owner.safety.contacts.add({ name: '媽媽', phone: '0912 345 678' });
    expect(added).toMatchObject({
      name: '媽媽',
      phone: '+886912345678',
      notifyAfterMeal: false,
    });

    const listed = await owner.safety.contacts.list();
    expect(listed.items).toHaveLength(1);
    expect(listed.items[0]).toMatchObject({
      id: added.id,
      name: '媽媽',
      phone: '+886912345678',
      notifyAfterMeal: false,
    });

    const stored = server.h.sqlite
      .prepare('SELECT phone_e164, notify_after_meal FROM safety_contacts WHERE id = ?')
      .get(added.id) as { phone_e164: string; notify_after_meal: number } | undefined;
    expect(stored?.phone_e164).toBe('+886912345678');
    expect(stored?.notify_after_meal).toBe(0);
  });

  it('accepts every supported input shape as the same E.164 number', async () => {
    const server = makeServer();
    const owner = server.caller(addUser(server.h, '我'));

    for (const phone of ['0912345678', '912345678', '+886 912-345-678']) {
      const added = await owner.safety.contacts.add({ name: '朋友', phone });
      expect(added.phone).toBe('+886912345678');
    }
  });

  it('rejects a phone that is not a Taiwan mobile', async () => {
    const server = makeServer();
    const owner = server.caller(addUser(server.h, '我'));

    await expect(
      owner.safety.contacts.add({ name: '陌生人', phone: '+123456789' }),
    ).rejects.toMatchObject({ code: 'BAD_REQUEST', message: SAFETY_ERRORS.phoneInvalid });
    expect((await owner.safety.contacts.list()).items).toEqual([]);
  });

  it('caps the list at SAFETY_CONTACTS_MAX', async () => {
    const server = makeServer();
    const owner = server.caller(addUser(server.h, '我'));

    for (let index = 0; index < SAFETY_CONTACTS_MAX; index += 1) {
      await owner.safety.contacts.add({ name: `聯絡人${index}`, phone: '0912345678' });
    }
    await expect(
      owner.safety.contacts.add({ name: '第四位', phone: '0912345678' }),
    ).rejects.toMatchObject({ code: 'FORBIDDEN', message: SAFETY_ERRORS.contactsFull });
    expect((await owner.safety.contacts.list()).items).toHaveLength(SAFETY_CONTACTS_MAX);
  });

  it('hides contacts from other users and refuses their edits', async () => {
    const server = makeServer();
    const owner = server.caller(addUser(server.h, '我'));
    const stranger = server.caller(addUser(server.h, '別人'));
    const added = await owner.safety.contacts.add({ name: '媽媽', phone: '0912345678' });

    expect((await stranger.safety.contacts.list()).items).toEqual([]);
    await expect(
      stranger.safety.contacts.update({ id: added.id, name: '不是我' }),
    ).rejects.toMatchObject({ code: 'NOT_FOUND', message: SAFETY_ERRORS.contactNotFound });
    await expect(stranger.safety.contacts.remove({ id: added.id })).rejects.toMatchObject({
      code: 'NOT_FOUND',
      message: SAFETY_ERRORS.contactNotFound,
    });
    expect((await owner.safety.contacts.list()).items).toHaveLength(1);
  });

  it('updates only the supplied fields', async () => {
    const server = makeServer();
    const owner = server.caller(addUser(server.h, '我'));
    const added = await owner.safety.contacts.add({ name: '媽媽', phone: '0912345678' });

    const renamed = await owner.safety.contacts.update({ id: added.id, name: '阿姨' });
    expect(renamed).toMatchObject({ id: added.id, name: '阿姨', phone: '+886912345678' });

    const renumbered = await owner.safety.contacts.update({
      id: added.id,
      phone: '0987-654-321',
    });
    expect(renumbered).toMatchObject({ id: added.id, name: '阿姨', phone: '+886987654321' });

    await expect(
      owner.safety.contacts.update({ id: added.id, phone: 'not a phone' }),
    ).rejects.toMatchObject({ code: 'BAD_REQUEST', message: SAFETY_ERRORS.phoneInvalid });
    expect((await owner.safety.contacts.list()).items[0]).toMatchObject({
      name: '阿姨',
      phone: '+886987654321',
    });
  });

  it('removes a contact and reports an unknown id as not found', async () => {
    const server = makeServer();
    const owner = server.caller(addUser(server.h, '我'));
    const added = await owner.safety.contacts.add({ name: '媽媽', phone: '0912345678' });

    await expect(owner.safety.contacts.remove({ id: added.id })).resolves.toEqual({ ok: true });
    expect((await owner.safety.contacts.list()).items).toEqual([]);
    await expect(owner.safety.contacts.remove({ id: added.id })).rejects.toMatchObject({
      code: 'NOT_FOUND',
      message: SAFETY_ERRORS.contactNotFound,
    });
    await expect(
      owner.safety.contacts.update({ id: added.id, name: '不存在' }),
    ).rejects.toMatchObject({ code: 'NOT_FOUND', message: SAFETY_ERRORS.contactNotFound });
  });
});
