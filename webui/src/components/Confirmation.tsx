import { useEffect, useId, useRef, useState } from "react";

interface Confirmation {
  title: string;
  detail?: string;
  action: string;
}

export function useConfirmation() {
  const dialog = useRef<HTMLDialogElement>(null);
  const pending = useRef<((result: boolean) => void) | null>(null);
  const [request, setRequest] = useState<Confirmation | null>(null);
  const titleId = useId();
  const detailId = useId();

  useEffect(() => {
    const node = dialog.current;
    if (request && node && !node.open) {
      node.returnValue = "";
      node.showModal();
    }
  }, [request]);
  useEffect(() => () => { pending.current?.(false); pending.current = null; }, []);

  const ask = (next: Confirmation) => new Promise<boolean>((resolve) => {
    pending.current?.(false);
    pending.current = resolve;
    setRequest(next);
  });
  const handleClose = () => {
    const resolve = pending.current;
    pending.current = null;
    setRequest(null);
    resolve?.(dialog.current?.returnValue === "confirm");
  };

  const confirmation = <dialog ref={dialog} onClose={handleClose} className="confirm-dialog"
    aria-labelledby={titleId} aria-describedby={request?.detail ? detailId : undefined}>
    {request && <>
      <h2 id={titleId}>{request.title}</h2>
      {request.detail && <p id={detailId}>{request.detail}</p>}
      <div className="btnrow">
        <button className="btn" type="button" autoFocus onClick={() => dialog.current?.close("cancel")}>Cancel</button>
        <button className="btn danger" type="button" onClick={() => dialog.current?.close("confirm")}>{request.action}</button>
      </div>
    </>}
  </dialog>;

  return { ask, confirmation };
}
