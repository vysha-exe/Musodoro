
from flask import Flask, send_from_directory
from flask_socketio import SocketIO, emit
from pylsl import resolve_streams, StreamInlet
import threading
import json
import numpy as np
from processing import BandProcessor

app = Flask(__name__, static_folder='../frontend/build', static_url_path='/')
socketio = SocketIO(app, cors_allowed_origins="*")

# Global processor (will be initialized with actual sampling rate)
processor = None
# Store connection info for new clients
stream_connection_info = None

def convert_to_native_types(obj):
    """Convert numpy types and other non-JSON-serializable types to native Python types."""
    if isinstance(obj, dict):
        return {k: convert_to_native_types(v) for k, v in obj.items()}
    elif isinstance(obj, (list, tuple)):
        return [convert_to_native_types(item) for item in obj]
    elif isinstance(obj, (np.integer, np.floating)):
        return float(obj) if isinstance(obj, np.floating) else int(obj)
    elif isinstance(obj, np.ndarray):
        return obj.tolist()
    else:
        return obj

def lsl_reader_thread():
    print("\n" + "="*60)
    print("Please connect your Blue Muse headset and start streaming in BlueMuse.")
    print("Waiting for LSL EEG stream (type='EEG')...")
    print("="*60 + "\n")
    
    # Wait for stream with retries
    max_retries = 60  # Wait up to 60 seconds
    retry_count = 0
    stream_info = None
    
    while stream_info is None and retry_count < max_retries:
        # Get all available streams
        all_streams = resolve_streams(wait_time=1.0)
        # Debug: print what streams we found
        if all_streams:
            print(f"Found {len(all_streams)} stream(s):")
            for s in all_streams:
                print(f"  - Name: {s.name()}, Type: {s.type()}, Channels: {s.channel_count()}")
        # Filter for EEG streams
        eeg_streams = [s for s in all_streams if s.type() == 'EEG']
        if eeg_streams:
            stream_info = eeg_streams[0]
            print(f"Found EEG stream: {stream_info.name()}")
        else:
            retry_count += 1
            if retry_count % 5 == 0:  # Print every 5 seconds
                print(f"Still waiting for Blue Muse stream... ({retry_count}s)")
    
    if stream_info is None:
        print("ERROR: No LSL EEG stream found. Please ensure BlueMuse is running and streaming.")
        socketio.emit('error', {'message': 'No LSL EEG stream found. Please connect Blue Muse and start streaming.'})
        return
    
    # Create inlet from stream info
    inlet = StreamInlet(stream_info)
    
    # Get actual sampling rate from stream
    actual_fs = int(stream_info.nominal_srate())
    if actual_fs == 0:
        # Fallback: estimate from stream info or use default
        actual_fs = 256
        print(f"Warning: Could not detect sampling rate, using default {actual_fs} Hz")
    else:
        print(f"Detected sampling rate: {actual_fs} Hz")
    
    # Initialize processor with actual sampling rate
    global processor
    processor = BandProcessor(fs=actual_fs)
    
    print(f"Connected to LSL stream: {stream_info.name()}")
    print(f"Stream has {stream_info.channel_count()} channels")
    # Store connection info for new clients
    global stream_connection_info
    stream_connection_info = {
        'sampling_rate': actual_fs,
        'stream_name': stream_info.name()
    }
    # Emit to all connected clients
    socketio.emit('connected', stream_connection_info)
    print("Emitted 'connected' event to clients")
    
    buffer = []
    timestamps = []
    # Calculate batch size for 2 seconds of data (for 0.5 Hz frequency resolution)
    batch_size = actual_fs * 2  # 2 second batches based on actual sampling rate
    
    while True:
        sample, ts = inlet.pull_sample(timeout=1.0)
        if sample is None:
            continue
        # sample is list of channel values; convert to numpy
        buffer.append(sample)
        timestamps.append(ts)
        if len(buffer) >= batch_size:
            data = np.array(buffer)  # shape (batch_size, n_channels)
            if processor is not None:
                processor.process_chunk(data, timestamps)
                # emit band powers to clients
                bands = processor.get_latest_band_powers()
                if bands:
                    # Convert numpy types to native Python types for JSON serialization
                    bands_serialized = convert_to_native_types(bands)
                    
                    # Separate peak frequencies - they seem to be getting filtered by SocketIO
                    peak_freqs = {k: v for k, v in bands_serialized.items() if k.endswith('_peak_freq')}
                    other_data = {k: v for k, v in bands_serialized.items() if not k.endswith('_peak_freq')}
                    
                    # Rename peak frequency keys to simpler names without underscores at the end
                    peak_freqs_renamed = {}
                    for k, v in peak_freqs.items():
                        # Convert "delta_peak_freq" -> "deltaPeakFreq"
                        parts = k.replace('_peak_freq', '').split('_')
                        new_key = parts[0] + ''.join(word.capitalize() for word in parts[1:]) + 'PeakFreq'
                        peak_freqs_renamed[new_key] = v
                    
                    # Combine everything
                    bands_final = {**other_data, **peak_freqs_renamed}
                    
                    # Also send peak frequencies as a separate event with original names
                    if peak_freqs:
                        print(f"[DEBUG] Sending peak frequencies separately: {list(peak_freqs.keys())}")
                        with app.app_context():
                            socketio.emit('peak_frequencies', peak_freqs)
                    
                    # Emit main bands data
                    with app.app_context():
                        socketio.emit('bands', bands_final)
            buffer = []
            timestamps = []

@socketio.on('connect')
def on_connect():
    print('Client connected')
    # If stream is already connected, send the connection info to the new client
    global stream_connection_info
    if stream_connection_info:
        # Emit to the specific client that just connected
        emit('connected', stream_connection_info)
        print(f"Sent existing stream info to new client: {stream_connection_info}")

@app.route('/')
def index():
    return send_from_directory(app.static_folder, 'index.html')

def start_lsl_thread():
    t = threading.Thread(target=lsl_reader_thread, daemon=True)
    t.start()

if __name__ == '__main__':
    start_lsl_thread()
    socketio.run(app, host='0.0.0.0', port=5000)
