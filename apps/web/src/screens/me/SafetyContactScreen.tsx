/** 安全聯絡人 sheet (WP3.8): add or edit one safety contact over 安全中心. */
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useEffect, useRef, useState } from 'react';
import { useLocation, useNavigate } from 'react-router';

import { useTRPC } from '../../lib/trpc';
import { Button, Field, Modal, RoundButton } from '../../ui';
import { formatSafetyPhone } from './labels';

export function SafetyContactScreen() {
  const trpc = useTRPC();
  const queryClient = useQueryClient();
  const navigate = useNavigate();
  const location = useLocation();
  const contactId = new URLSearchParams(location.search).get('id');
  const editing = contactId !== null;

  const session = useQuery({ ...trpc.auth.session.queryOptions(), retry: false });
  const contacts = useQuery({
    ...trpc.safety.contacts.list.queryOptions(),
    retry: false,
    enabled: session.data != null,
  });
  const contact = editing ? contacts.data?.items.find((item) => item.id === contactId) : undefined;

  const [name, setName] = useState('');
  const [phone, setPhone] = useState('');
  const [toast, setToast] = useState<string | null>(null);
  const loadedFor = useRef<string | null>(null);

  useEffect(() => {
    if (!editing || contact === undefined || loadedFor.current === contactId) return;
    loadedFor.current = contactId;
    setName(contact.name);
    setPhone(formatSafetyPhone(contact.phone));
  }, [contact, contactId, editing]);

  useEffect(() => {
    if (toast === null) return undefined;
    const timer = window.setTimeout(() => setToast(null), 2_600);
    return () => window.clearTimeout(timer);
  }, [toast]);

  const close = () => {
    if (location.key !== 'default') {
      void navigate(-1);
    } else {
      void navigate('/safety');
    }
  };

  const refresh = () => {
    void queryClient.invalidateQueries({ queryKey: trpc.safety.contacts.list.queryKey() });
  };

  const saved = () => {
    refresh();
    close();
  };

  const add = useMutation(
    trpc.safety.contacts.add.mutationOptions({
      onSuccess: saved,
      onError: (error) => setToast(error.message || '儲存失敗，請再試一次'),
    }),
  );
  const update = useMutation(
    trpc.safety.contacts.update.mutationOptions({
      onSuccess: saved,
      onError: (error) => setToast(error.message || '儲存失敗，請再試一次'),
    }),
  );

  const remove = useMutation(
    trpc.safety.contacts.remove.mutationOptions({
      onSuccess: () => {
        refresh();
        close();
      },
      onError: (error) => setToast(error.message || '刪除失敗，請再試一次'),
    }),
  );

  const canSave = name.trim() !== '' && phone.trim() !== '' && !add.isPending && !update.isPending;

  const submit = () => {
    if (!canSave) return;
    const trimmedName = name.trim();
    const trimmedPhone = phone.trim();
    if (contactId !== null) {
      update.mutate({ id: contactId, name: trimmedName, phone: trimmedPhone });
    } else {
      add.mutate({ name: trimmedName, phone: trimmedPhone });
    }
  };

  return (
    <Modal bot animUp className="bm-safety-contact">
      <div className="m-hd">
        <RoundButton icon="x" label="關閉" onClick={close} />
        <div className="hd-t">{editing ? '編輯安全聯絡人' : '新增安全聯絡人'}</div>
        <span />
      </div>

      <span className="lab">名字</span>
      <Field
        value={name}
        placeholder="名字"
        maxLength={40}
        onChange={(event) => setName(event.target.value)}
      />

      <span className="lab">電話</span>
      <Field
        type="tel"
        inputMode="tel"
        value={phone}
        placeholder="0912 345 678"
        onChange={(event) => setPhone(event.target.value)}
      />

      <Button variant="coral" full disabled={!canSave} onClick={submit}>
        儲存
      </Button>
      {editing ? (
        <Button
          variant="line"
          full
          disabled={remove.isPending}
          onClick={() => remove.mutate({ id: contactId })}
        >
          刪除
        </Button>
      ) : null}

      {toast === null ? null : (
        <div className="bm-toast" role="status">
          {toast}
        </div>
      )}
    </Modal>
  );
}
