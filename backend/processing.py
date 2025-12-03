
import numpy as np
from scipy.signal import butter, filtfilt, welch

class BandProcessor:
    def __init__(self, fs=256):
        self.fs = fs
        self.buffer = []
        self.times = []
        self.latest_powers = None
        self.calibration_seconds = 30
        self.calibrated = False
        self.calib_beta_vals = []
        self.beta_threshold = None  # will be set after calibration

    def bandpass(self, data, low=1.0, high=45.0, order=4):
        nyq = 0.5 * self.fs
        lown = low / nyq
        highn = high / nyq
        b, a = butter(order, [lown, highn], btype='band')
        return filtfilt(b, a, data, axis=0)

    def compute_band_powers(self, data):
        # data: (n_samples, n_channels)
        # compute PSD per channel and average across channels
        # Use nperseg=512 for 0.5 Hz frequency resolution (fs=256, so 256/512=0.5 Hz)
        freqs, psd = welch(data, fs=self.fs, nperseg=min(512, data.shape[0]), axis=0)
        # psd shape: (n_freqs, n_channels)
        psd_mean = np.mean(psd, axis=1)  # average across channels, shape: (n_freqs,)
        
        bands = {
            'delta': (0.5, 4),
            'theta': (4, 8),
            'alpha': (8, 12),
            'beta': (12, 30),
            'gamma': (30, 45)
        }
        
        # Only consider frequencies in our band range (0.5-45 Hz) for total power
        freq_mask = (freqs >= 0.5) & (freqs <= 45.0)
        total_power = np.trapz(psd_mean[freq_mask], freqs[freq_mask])
        
        band_powers = {}
        for name, (fmin, fmax) in bands.items():
            mask = (freqs >= fmin) & (freqs < fmax)
            if np.any(mask):
                power = np.trapz(psd_mean[mask], freqs[mask])
                # Calculate peak frequency (frequency with maximum power in this band)
                band_freqs = freqs[mask]
                band_psd = psd_mean[mask]
                peak_idx = np.argmax(band_psd)
                peak_freq = float(band_freqs[peak_idx])
            else:
                power = 0.0
                peak_freq = float((fmin + fmax) / 2.0)  # Default to center frequency
            band_powers[name] = float(power)
            band_powers[name + '_peak_freq'] = peak_freq
        
        # Calculate relative powers (fraction of total power in 0.5-45 Hz range)
        for name in list(band_powers.keys()):
            if not name.endswith('_peak_freq'):
                band_powers[name + '_rel'] = float(band_powers[name] / (total_power + 1e-12))
        
        return band_powers

    def process_chunk(self, data, timestamps):
        # basic preprocessing: convert to numpy, remove DC, bandpass 1-45Hz
        data = np.asarray(data, dtype=float)
        if data.shape[0] < 10:
            return
        # Remove DC offset (mean) from each channel
        data = data - np.mean(data, axis=0, keepdims=True)
        # Apply bandpass filter
        filtered = self.bandpass(data, low=1.0, high=45.0)
        bands = self.compute_band_powers(filtered)
        self.latest_powers = bands
        # calibration for beta thresholding
        if not self.calibrated:
            self.calib_beta_vals.append(bands['beta_rel'])
            # Calculate how many chunks we need for calibration period
            # Each chunk is approximately 2 seconds (batch_size = fs * 2 samples)
            chunks_per_second = 0.5  # Each chunk is 2 seconds, so 0.5 chunks per second
            chunks_needed = int(self.calibration_seconds * chunks_per_second)
            if len(self.calib_beta_vals) >= chunks_needed:
                # compute threshold: mean + 1.5*std (user-adaptive)
                arr = np.array(self.calib_beta_vals)
                mean = arr.mean()
                std = arr.std()
                self.beta_threshold = float(mean + 1.5 * std)
                self.calibrated = True
                print(f"Calibration complete! Beta threshold set to {self.beta_threshold:.4f}")
        return

    def get_latest_band_powers(self):
        if self.latest_powers is None:
            return None
        out = dict(self.latest_powers)
        out['beta_threshold'] = self.beta_threshold
        return out
