import { useId, useState, type FormEvent } from "react";
import { ROOM_PATTERN } from "../../shared/protocol.ts";

interface Props {
  initialRoom: string;
  error?: string | null;
  onJoin: (room: string, name: string) => void;
}

export function JoinForm({ initialRoom, error, onJoin }: Props) {
  const [room, setRoom] = useState(initialRoom);
  const [name, setName] = useState("");
  const [touched, setTouched] = useState(false);
  const roomId = useId();
  const nameId = useId();
  const roomOk = ROOM_PATTERN.test(room);
  const nameOk = name.trim().length >= 1 && name.trim().length <= 32;

  const submit = (e: FormEvent) => {
    e.preventDefault();
    setTouched(true);
    if (roomOk && nameOk) onJoin(room, name.trim());
  };

  return (
    <form onSubmit={submit} noValidate className="mx-auto mt-10 w-full max-w-sm space-y-4 rounded-2xl bg-zinc-900 p-6 ring-1 ring-white/10">
      <h2 className="text-lg font-semibold">Join a call</h2>
      <p className="text-sm text-zinc-400">
        Two people, one room. Open the same room link in a second tab or on another device on this network.
      </p>
      <div className="space-y-1">
        <label htmlFor={nameId} className="block text-sm font-medium">
          Your name
        </label>
        <input
          id={nameId}
          value={name}
          onChange={(e) => setName(e.target.value)}
          maxLength={32}
          autoComplete="nickname"
          aria-invalid={touched && !nameOk}
          className="w-full rounded-lg bg-zinc-800 px-3 py-2 ring-1 ring-white/10 focus:outline-none focus:ring-2 focus:ring-sky-400"
        />
        {touched && !nameOk && <p className="text-sm text-red-400">Enter a name.</p>}
      </div>
      <div className="space-y-1">
        <label htmlFor={roomId} className="block text-sm font-medium">
          Room
        </label>
        <input
          id={roomId}
          value={room}
          onChange={(e) => setRoom(e.target.value.toLowerCase())}
          aria-invalid={touched && !roomOk}
          aria-describedby={`${roomId}-hint`}
          className="w-full rounded-lg bg-zinc-800 px-3 py-2 font-mono ring-1 ring-white/10 focus:outline-none focus:ring-2 focus:ring-sky-400"
        />
        <p id={`${roomId}-hint`} className={`text-sm ${touched && !roomOk ? "text-red-400" : "text-zinc-400"}`}>
          3–32 characters: a–z, 0–9 and dashes.
        </p>
      </div>
      {error && (
        <p role="alert" className="rounded-lg bg-red-950 px-3 py-2 text-sm text-red-200">
          {error}
        </p>
      )}
      <button type="submit" className="w-full rounded-lg bg-sky-500 px-4 py-2.5 font-semibold text-zinc-950 hover:bg-sky-400">
        Join with camera and mic
      </button>
    </form>
  );
}
