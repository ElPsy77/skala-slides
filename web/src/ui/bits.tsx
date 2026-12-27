import { X } from "lucide-react";
import { type ButtonHTMLAttributes, Fragment, type ReactNode, useEffect, useId, useRef } from "react";
import { useToasts } from "../state/toasts";

type ButtonProps = ButtonHTMLAttributes<HTMLButtonElement> & { kind?: "plain" | "primary" | "quiet" | "danger"; large?: boolean };
export function Button({ kind = "plain", large, className = "", type = "button", ...rest }: ButtonProps) {
  return <button type={type} className={`button ${kind === "plain" ? "" : kind} ${large ? "large" : ""} ${className}`} {...rest} />;
}

export function IconButton({ label, className = "", type = "button", ...rest }: ButtonHTMLAttributes<HTMLButtonElement> & { label: string }) {
  return <button type={type} className={`icon-button ${className}`} aria-label={label} title={label} {...rest} />;
}

export interface MenuItem {
  label: string;
  run: () => void;
  icon?: ReactNode;
  hint?: string;
  danger?: boolean;
  disabled?: boolean;
  /** Черта перед пунктом. */
  apart?: boolean;
}

/** Кнопка с выпадающим меню. Меню живёт в верхнем слое и не обрезается панелями. */
export function Menu({ label, items, children, className = "icon-button" }: { label: string; items: MenuItem[]; children: ReactNode; className?: string }) {
  const id = useId();
  const button = useRef<HTMLButtonElement>(null);
  const menu = useRef<HTMLDivElement>(null);
  const place = () => {
    const [b, m] = [button.current!.getBoundingClientRect(), menu.current!];
    const { offsetWidth: w, offsetHeight: h } = m;
    // У кнопки с подписью меню открывается от левого края, у значка от правого: так оно не ложится на соседний текст.
    const left = b.width > 60 || b.right - w < 8 ? b.left : b.right - w;
    m.style.left = `${Math.max(8, Math.min(left, innerWidth - w - 8))}px`;
    m.style.top = `${b.bottom + 4 + h > innerHeight - 8 && b.top - 4 - h > 8 ? b.top - 4 - h : Math.min(b.bottom + 4, innerHeight - h - 8)}px`;
  };
  const move = (by: number) => {
    const all = [...menu.current!.querySelectorAll<HTMLButtonElement>("button:not(:disabled)")];
    all[(all.indexOf(document.activeElement as HTMLButtonElement) + by + all.length) % all.length]?.focus();
  };
  return (
    <>
      <button ref={button} type="button" className={className} aria-label={label} title={label} aria-haspopup="menu" popoverTarget={id}>
        {children}
      </button>
      <div
        ref={menu} id={id} popover="auto" role="menu" className="menu"
        onToggle={(e) => {
          if (e.newState !== "open") return;
          place();
          menu.current!.querySelector<HTMLButtonElement>("button:not(:disabled)")?.focus();
        }}
        onKeyDown={(e) => {
          if (e.key === "ArrowDown") move(1);
          else if (e.key === "ArrowUp") move(-1);
          else return;
          e.preventDefault();
          e.stopPropagation();
        }}
      >
        {items.map((x) => (
          <Fragment key={x.label}>
            {x.apart && <hr />}
            <button
              type="button" role="menuitem" className={x.danger ? "danger" : ""} disabled={x.disabled}
              onClick={() => {
                menu.current!.hidePopover();
                x.run();
              }}
            >
              {x.icon}
              {x.label}
              {x.hint && <span className="hint">{x.hint}</span>}
            </button>
          </Fragment>
        ))}
      </div>
    </>
  );
}

/** Без onClose окно закрывается только ответом на вопрос. */
export function Dialog({ title, onClose, children, footer, wide }: { title: string; onClose?: () => void; children: ReactNode; footer?: ReactNode; wide?: boolean }) {
  const ref = useRef<HTMLDialogElement>(null);
  const id = useId();
  useEffect(() => {
    const d = ref.current!;
    d.showModal();
    d.focus(); // иначе рамка фокуса встаёт на крестик, будто он тут главный
    return () => d.close();
  }, []);
  return (
    <dialog
      ref={ref} className={`dialog ${wide ? "wide" : ""}`} aria-labelledby={id} tabIndex={-1}
      onCancel={(e) => {
        e.preventDefault();
        onClose?.();
      }}
      onMouseDown={(e) => e.target === ref.current && onClose?.()}
      onKeyDown={(e) => e.stopPropagation()}
    >
      <form method="dialog" onSubmit={(e) => e.preventDefault()}>
        <header>
          <h2 id={id} className="grow">{title}</h2>
          {onClose && <IconButton label="Закрыть" onClick={onClose}><X size={18} /></IconButton>}
        </header>
        <div className="body scroll">{children}</div>
        {footer && <footer>{footer}</footer>}
      </form>
    </dialog>
  );
}

export function Segmented<T extends string>({ label, value, options, onChange }: { label: string; value: T; options: { value: T; label: ReactNode; title?: string }[]; onChange: (v: T) => void }) {
  const name = useId();
  return (
    <div className="segmented" role="radiogroup" aria-label={label}>
      {options.map((o) => (
        <label key={o.value} title={o.title}>
          <input type="radio" name={name} checked={o.value === value} onChange={() => onChange(o.value)} aria-label={o.title} />
          {o.label}
        </label>
      ))}
    </div>
  );
}

export function Slider({ label, value, min, max, step = 1, onChange }: { label: string; value: number; min: number; max: number; step?: number; onChange: (v: number) => void }) {
  const id = useId();
  const put = (v: number) => Number.isFinite(v) && onChange(Math.min(max, Math.max(min, v)));
  const digits = step < 1 ? 1 : 0;
  return (
    <div className="slider">
      <label className="label" htmlFor={id}>{label}</label>
      <input id={id} type="range" min={min} max={max} step={step} value={value} onChange={(e) => put(e.target.valueAsNumber)} />
      <input
        className="input" type="number" min={min} max={max} step={step} aria-label={`${label}, число`} key={value} defaultValue={value.toFixed(digits)}
        onBlur={(e) => put(e.target.valueAsNumber)}
        onKeyDown={(e) => e.key === "Enter" && put(e.currentTarget.valueAsNumber)}
      />
    </div>
  );
}

export function Switch({ label, checked, onChange }: { label: string; checked: boolean; onChange: (v: boolean) => void }) {
  return (
    <label className="switch">
      <input type="checkbox" role="switch" checked={checked} onChange={(e) => onChange(e.target.checked)} />
      {label}
    </label>
  );
}

export function Swatches({ label, value, presets, onChange }: { label: string; value: string; presets: [string, string][]; onChange: (v: string) => void }) {
  return (
    <div className="field">
      <span className="label">{label}</span>
      <div className="swatches">
        {presets.map(([color, name]) => (
          <button key={color} type="button" className="swatch" style={{ background: color }} aria-label={name} title={name} aria-pressed={color.toLowerCase() === value.toLowerCase()} onClick={() => onChange(color)} />
        ))}
        <input type="color" value={value} aria-label={`${label}: свой цвет`} title="Свой цвет" onChange={(e) => onChange(e.target.value.toUpperCase())} />
      </div>
    </div>
  );
}

export function Toasts() {
  const { list, close } = useToasts();
  const ref = useRef<HTMLDivElement>(null);
  // Верхний слой: сообщение видно и поверх открытого окна.
  useEffect(() => {
    const d = ref.current;
    if (!d?.isConnected) return;
    if (d.matches(":popover-open")) d.hidePopover();
    if (list.length) d.showPopover();
  }, [list]);
  return (
    <div ref={ref} popover="manual" className="toasts" role="status" aria-live="polite">
      {list.map((t) => (
        <div key={t.id} className={`toast ${t.tone}`}>
          <span className="grow">{t.text}</span>
          {t.action && (
            <Button
              kind="quiet"
              onClick={() => {
                close(t.id);
                t.action!.run();
              }}
            >
              {t.action.label}
            </Button>
          )}
          <IconButton label="Закрыть сообщение" onClick={() => close(t.id)}><X size={16} /></IconButton>
        </div>
      ))}
    </div>
  );
}
