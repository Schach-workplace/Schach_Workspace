import { useState } from 'react';

export default function ChatPicture({
  url,
  name,
  thumbnail = false,
}: {
  url: string;
  name: string;
  thumbnail?: boolean;
}) {
  const [failed, setFailed] = useState(false);
  return failed ? (
    <span className="connect-picture-unavailable" role="status">
      Image preview unavailable
    </span>
  ) : (
    <img
      className={thumbnail ? 'connect-picture-thumbnail' : 'connect-picture-original'}
      src={url}
      alt={name}
      loading={thumbnail ? 'lazy' : 'eager'}
      onError={() => setFailed(true)}
    />
  );
}
