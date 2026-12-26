import { useEffect, useState } from "react";
import { api, type Door, errorText } from "../state/api";
import { desktop } from "../state/desktop";
import { toast } from "../state/toasts";
import { Button, Dialog } from "./bits";

/** Вход с телефона: пока человек не откроет его сам, программу видит только этот компьютер. */
export function PhoneDialog({ onClose }: { onClose: () => void }) {
  const [door, setDoor] = useState<Door | null>(null);
  const run = (work: () => Promise<Door>) => void work().then(setDoor, (e) => toast(errorText(e), { tone: "error" }));
  useEffect(() => run(api.door), []);
  return (
    <Dialog
      title="Открыть на телефоне" onClose={onClose}
      footer={door?.open ? <><Button onClick={() => run(api.closeDoor)}>Закрыть вход</Button><Button kind="primary" onClick={onClose}>Готово</Button></> : <Button kind="primary" disabled={!door} onClick={() => run(api.openDoor)}>Показать QR-код</Button>}
    >
      {door?.open ? (
        <div className="door">
          <img src={door.qr} alt="QR-код для входа с телефона" />
          <div>
            <p>Наведите камеру телефона на код и откройте ссылку.</p>
            <p className="muted small">Телефон и компьютер должны быть в одной сети. Если Windows спросит про доступ для {desktop ? "«Скалы»" : "Python"}, разрешите его.</p>
            <p className="muted small">Вход открыт, пока вы его не закроете или не завершите программу.</p>
          </div>
        </div>
      ) : (
        <p className="muted">Телефон откроет эти же презентации через ваш Wi‑Fi. В интернет ничего не уходит. Включайте вход только в своей сети: тот, кто увидит код, сможет править презентации.</p>
      )}
    </Dialog>
  );
}
