import { type ReactNode, useState } from "react";
import { type Status } from "../state/api";
import { type Channel, desktop, type Updates } from "../state/desktop";
import { Button, Dialog, Segmented, Switch } from "./bits";
import { Loading, useSetup } from "./Setup";
import { megabytes } from "./words";

const PROJECT = "https://github.com/ElPsy77/skala-slides";
/** Знак GitHub из набора Octicons (MIT): среди значков Lucide знаков компаний нет. */
const GitHubMark = () => (
  <svg viewBox="0 0 24 24" width={16} height={16} fill="currentColor" aria-hidden>
    <path d="M10.226 17.284c-2.965-.36-5.054-2.493-5.054-5.256 0-1.123.404-2.336 1.078-3.144-.292-.741-.247-2.314.09-2.965.898-.112 2.111.36 2.83 1.01.853-.269 1.752-.404 2.853-.404 1.1 0 1.999.135 2.807.382.696-.629 1.932-1.1 2.83-.988.315.606.36 2.179.067 2.942.72.854 1.101 2 1.101 3.167 0 2.763-2.089 4.852-5.098 5.234.763.494 1.28 1.572 1.28 2.807v2.336c0 .674.561 1.056 1.235.786 4.066-1.55 7.255-5.615 7.255-10.646C23.5 6.188 18.334 1 11.978 1 5.62 1 .5 6.188.5 12.545c0 4.986 3.167 9.12 7.435 10.669.606.225 1.19-.18 1.19-.786V20.63a2.9 2.9 0 0 1-1.078.224c-1.483 0-2.359-.808-2.987-2.313-.247-.607-.517-.966-1.034-1.033-.27-.023-.359-.135-.359-.27 0-.27.45-.471.898-.471.652 0 1.213.404 1.797 1.235.45.651.921.943 1.483.943.561 0 .92-.202 1.437-.719.382-.381.674-.718.944-.943" />
  </svg>
);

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
      <Block title="О программе">
        <p className="muted">Skala Slides {status.version}. Создатель проекта — ElPsy77. Программа бесплатная, её исходный код открыт по лицензии MIT.</p>
        <div className="row">
          {/* Окно Windows на чужие адреса не ходит: страницу откроет обычный браузер. */}
          {desktop
            ? <Button onClick={() => void desktop!.openFolder("project")}><GitHubMark />Страница проекта на GitHub</Button>
            : <a className="button" href={PROJECT} target="_blank" rel="noreferrer"><GitHubMark />Страница проекта на GitHub</a>}
        </div>
      </Block>
    </Dialog>
  );
}
