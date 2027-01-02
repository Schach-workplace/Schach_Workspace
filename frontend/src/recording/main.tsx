import ReactDOM from 'react-dom/client';
import { Room } from 'livekit-client';
import { RecordingPage } from './RecordingPage';
import { record } from './record';
import './recording.css';

// The recorder adds the address of the call and its own token.
const given = new URLSearchParams(window.location.search);
const address = given.get('url');
const token = given.get('token');
const root = document.getElementById('root')!;
if (address && token) {
  const room = new Room({ adaptiveStream: true });
  ReactDOM.createRoot(root).render(<RecordingPage room={room} />);
  // The reason stays out of the console: it can hold the token. The recorder gives up by itself without a start.
  record(room, address, token, root).catch(() => console.error('The call could not be opened for the recording.'));
}
