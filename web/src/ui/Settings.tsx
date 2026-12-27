import { type ReactNode, useState } from "react";
import { type Status } from "../state/api";
import { type Channel, desktop, type Updates } from "../state/desktop";
import { Button, Dialog, Segmented, Switch } from "./bits";
import { Loading, useSetup } from "./Setup";
import { megabytes } from "./words";

function Block({ title, children }: { title: string; children: ReactNode }) {
  return <section className="setting"><h3>{title}</h3>{children}</section>;
}

function Listening({ status, supplies: { setup, run, stop }, onChange }: { status: Status; supplies: ReturnType<typeof useSetup>; onChange: () => void }) {
  const [checked, setChecked] = useState(false);
  const { asr } = status;
  const gpu = setup?.gpu;
  return (
    <Block title="Распознавание">
      <p className="muted">
        {asr?.ready ? `Песни слушает ${asr.device === "cuda" ? `видеокарта${gpu ? ` ${gpu.card}` : ""}` : "процессор"}, без интернета.` : asr ? "Программа пока не слышит песни: нет модели или она повреждена." : "Проверяю…"}
        {gpu?.why && ` ${gpu.why}`}
      </p>
      {setup?.problem && <p className="warn" role="alert">{setup.problem}</p>}
      {setup?.note && <p role="status">{setup.note}</p>}
      {setup?.work ? <Loading work={setup.work} onStop={stop} /> : (
        <div className="row">
          <Button disabled={!setup} onClick={() => { setChecked(true); run("repair"); }}>Проверить и починить</Button>
          {gpu && !gpu.why && !gpu.used && (gpu.ready
            ? <Button kind="primary" onClick={() => void desktop!.restartServer()}>Включить видеокарту</Button>
            : <Button onClick={() => { setChecked(true); run("gpu"); }}>Ускорить на видеокарте, {megabytes(gpu.left)}</Button>)}
        </div>
      )}
      {gpu && !gpu.why && !gpu.used && !setup?.work && <p className="muted small">{gpu.ready ? "Всё скачано. Программа перезапустится за несколько секунд." : `${gpu.card} слушает песни в два-три раза быстрее процессора. Нужны библиотеки NVIDIA, они скачаются с pypi.org один раз.`}</p>}
      {checked && !setup?.work && !asr?.ready && <Button kind="quiet" onClick={onChange}>Проверить распознавание снова</Button>}
    </Block>
  );
}

export function SettingsDialog({ status, updates, look, onChange, onUpdate, onHistory, onClose }: { status: Status; updates: Updates | null; look: () => void; onChange: () => void; onUpdate: () => void; onHistory: () => void; onClose: () => void }) {
  const [asked, setAsked] = useState(false);
  const supplies = useSetup();
  const phase = updates?.phase.kind;
  const set = (change: { channel?: Channel; check?: boolean }) => void desktop!.settings(change).then(look);
  if (!supplies.asked) return null; // окно появляется сразу целым и не скачет под рукой
  return (
    <Dialog title="Настройки" onClose={onClose}>
      {desktop && updates && (
        <Block title="Обновления">
          {!updates.enabled ? <p className="muted">Версия {updates.current}. В этой сборке обновления выключены.</p> : (
            <>
              <p className="muted" role="status">
                Версия {updates.current}. {phase === "looking" ? "Смотрю, нет ли новой…" : updates.offer ? `Доступна ${updates.offer}.` : asked && updates.phase.kind === "trouble" ? updates.phase.text : asked && updates.checked ? "Новее пока нет." : ""}
              </p>
              <div className="row">
                {updates.offer ? <Button kind="primary" onClick={onUpdate}>Обновить до {updates.offer}</Button> : <Button disabled={phase === "looking"} onClick={() => { setAsked(true); void desktop!.check(true).then(look); setTimeout(look, 100); }}>Проверить обновления</Button>}
                <Button onClick={onHistory}>История версий</Button>
              </div>
              <Switch label="Проверять при открытии программы" checked={updates.check} onChange={(check) => set({ check })} />
              <div className="field">
                <span className="label">Какие версии предлагать</span>
                <Segmented<Channel> label="Какие версии предлагать" value={updates.channel} onChange={(channel) => set({ channel })} options={[{ value: "stable", label: "Проверенные (Stable)" }, { value: "beta", label: "Пробные (Beta)" }]} />
                <p className="muted small">{updates.channel === "beta" ? "Пробные выходят сразу после каждой правки, в них бывают ошибки. Вернуться на проверенную можно в «Истории версий»." : "Проверенные выходят реже: каждую сначала испытали."}</p>
              </div>
            </>
          )}
        </Block>
      )}
      <Listening status={status} supplies={supplies} onChange={onChange} />
      <Block title="Где лежат презентации">
        <p className="muted path">{status.home}</p>
        <p className="muted small">Здесь же записи песен, картинки, прежние версии и модель. {desktop ? "При обновлении всё остаётся на месте. При удалении программы презентации, записи и картинки тоже остаются, а про остальное она спросит." : "Обновление и удаление программы эту папку не трогают."}</p>
        {desktop && <div className="row"><Button onClick={() => void desktop!.openFolder("data")}>Открыть папку</Button><Button onClick={() => void desktop!.openFolder("logs")}>Журнал</Button><Button onClick={() => void desktop!.openFolder("licenses")}>Лицензии</Button></div>}
      </Block>
    </Dialog>
  );
}
