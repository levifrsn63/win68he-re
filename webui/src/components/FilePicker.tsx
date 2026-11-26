import { useId, useState, type DragEvent } from "react";

export default function FilePicker({ title, formats, accept, disabled, onFile }: {
  title: string;
  formats: string;
  accept: string;
  disabled?: boolean;
  onFile: (file: File) => void | Promise<void>;
}) {
  const id = useId();
  const [name, setName] = useState("");
  const [dragging, setDragging] = useState(false);
  const choose = (file?: File) => {
    if (disabled || !file) return;
    setName(file.name);
    void onFile(file);
  };
  const drop = (event: DragEvent<HTMLDivElement>) => {
    if (!event.dataTransfer.types.includes("Files")) return;
    event.preventDefault();
    setDragging(false);
    choose(event.dataTransfer.files[0]);
  };

  return <div className={dragging ? "file-picker dragging" : "file-picker"}
    onDragOver={(event) => {
      if (event.dataTransfer.types.includes("Files")) {
        event.preventDefault();
        if (!disabled) setDragging(true);
      }
    }}
    onDragLeave={(event) => {
      if (!event.currentTarget.contains(event.relatedTarget as Node | null)) setDragging(false);
    }} onDrop={drop}>
    <input id={id} type="file" accept={accept} disabled={disabled} className="file-picker-native"
      aria-label={title} onChange={(event) => {
        const file = event.currentTarget.files?.[0];
        event.currentTarget.value = "";
        choose(file);
      }} />
    <label htmlFor={id} className="file-picker-label">
      <span className="file-picker-copy"><strong>{name || title}</strong><span>{formats}</span></span>
      <span className="file-picker-action">Browse files</span>
    </label>
  </div>;
}
