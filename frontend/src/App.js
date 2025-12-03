
import React, { useEffect, useState, useRef } from 'react';
import io from 'socket.io-client';

const socket = io('http://localhost:5000');

// Format power values in a readable way (avoid scientific notation)
function formatPowerValue(value) {
  if (value === null || value === undefined || isNaN(value)) return 'N/A';
  if (value === 0) return '0.00';
  
  // For very large values, use comma separators instead of scientific notation
  if (Math.abs(value) >= 1000) {
    return value.toLocaleString('en-US', { maximumFractionDigits: 2, minimumFractionDigits: 2 });
  }
  // For smaller values, show 2 decimal places
  return value.toFixed(2);
}

function App() {
  const [bands, setBands] = useState(null);
  const [peakFreqs, setPeakFreqs] = useState({});
  const [alert, setAlert] = useState(false);
  const [showPopup, setShowPopup] = useState(false);
  const [connectionStatus, setConnectionStatus] = useState('connecting');
  const [streamInfo, setStreamInfo] = useState(null);
  const betaHistoryRef = useRef([]);
  const CONSISTENT_THRESHOLD_SECONDS = 5; // Require 5 seconds of high beta
  const CHECK_INTERVAL_MS = 1000; // Check every second (assuming 1 batch per second)

  useEffect(() => {
    console.log('Setting up socket listeners...');
    
    socket.on('connect', () => {
      setConnectionStatus('connected');
      console.log('Socket connected to backend');
    });

    socket.on('disconnect', () => {
      setConnectionStatus('disconnected');
      console.log('Disconnected from backend');
    });

    socket.on('connected', (data) => {
      console.log('Received LSL stream connected event:', data);
      setConnectionStatus('streaming');
      setStreamInfo(data);
    });

    socket.on('error', (data) => {
      setConnectionStatus('error');
      console.error('Error:', data.message);
    });

    socket.on('peak_frequencies', (data) => {
      console.log('Received peak_frequencies event:', data);
      setPeakFreqs(data);
    });

    socket.on('bands', (data) => {
      console.log('Received bands data:', data);
      console.log('All keys in data:', Object.keys(data));
      console.log('Keys containing "peak":', Object.keys(data).filter(k => k.includes('peak')));
      
      // Try to find peak frequencies with different approaches
      const peakFreqs = {};
      
      // First, try nested structure
      if (data.peak_frequencies && typeof data.peak_frequencies === 'object') {
        console.log('Found nested peak_frequencies object:', data.peak_frequencies);
        Object.assign(peakFreqs, data.peak_frequencies);
      }
      
      // Also check top-level keys
      for (const key of Object.keys(data)) {
        if (key.endsWith('_peak_freq')) {
          peakFreqs[key] = data[key];
        }
      }
      console.log('Found peak frequency keys (combined):', peakFreqs);
      
      // If we found peak frequencies, merge them into the data object
      if (Object.keys(peakFreqs).length > 0) {
        Object.assign(data, peakFreqs);
        console.log(' Merged peak frequencies into data object');
      }
      
      // Also try bracket notation
      console.log('Bracket notation test:', {
        'data["delta_peak_freq"]': data["delta_peak_freq"],
        'data["alpha_peak_freq"]': data["alpha_peak_freq"],
        'data.hasOwnProperty("delta_peak_freq")': data.hasOwnProperty('delta_peak_freq'),
        'data.hasOwnProperty("alpha_peak_freq")': data.hasOwnProperty('alpha_peak_freq')
      });
      
      // Log the full data structure (first time only)
      if (!window._loggedDataStructure) {
        console.log('FULL DATA STRUCTURE:', JSON.stringify(data, null, 2));
        window._loggedDataStructure = true;
      }
      
      console.log('Peak frequencies (direct access):', {
        delta: data.delta_peak_freq,
        theta: data.theta_peak_freq,
        alpha: data.alpha_peak_freq,
        beta: data.beta_peak_freq,
        gamma: data.gamma_peak_freq
      });
      
      // Debug: Check each peak frequency explicitly
      console.log('Type checks:', {
        'delta_peak_freq type': typeof data.delta_peak_freq,
        'delta_peak_freq value': data.delta_peak_freq,
        'delta_peak_freq is undefined': data.delta_peak_freq === undefined,
        'delta_peak_freq is null': data.delta_peak_freq === null,
        'delta_peak_freq is NaN': isNaN(data.delta_peak_freq),
        'delta_peak_freq !== undefined && !== null': data.delta_peak_freq !== undefined && data.delta_peak_freq !== null
      });
      setBands(data);
      // Track beta values over time for "consistently high" detection
      if (data.beta_rel !== undefined && data.beta_threshold !== null && data.beta_threshold !== undefined) {
        const isHigh = data.beta_rel > data.beta_threshold;
        const now = Date.now();
        
        // Add current reading to history
        betaHistoryRef.current.push({ timestamp: now, isHigh });
        
        // Keep only recent history (last 1 minute + 10 second buffer)
        const cutoff = now - ((CONSISTENT_THRESHOLD_SECONDS + 10) * 1000);
        betaHistoryRef.current = betaHistoryRef.current.filter(entry => entry.timestamp > cutoff);
        
        // Check if beta has been consistently high
        const recentHighCount = betaHistoryRef.current.filter(entry => entry.isHigh).length;
        const recentTotal = betaHistoryRef.current.length;
        
        // Require at least CONSISTENT_THRESHOLD_SECONDS consecutive high readings
        if (recentTotal >= CONSISTENT_THRESHOLD_SECONDS && recentHighCount >= CONSISTENT_THRESHOLD_SECONDS) {
          if (!alert) {
          setAlert(true);
            setShowPopup(true);
          }
        } else {
          // Reset alert if beta drops below threshold
          if (alert && !isHigh) {
            // Only clear after a few low readings to avoid flickering
            const recentLowCount = recentTotal - recentHighCount;
            if (recentLowCount >= 2) {
          setAlert(false);
            }
          }
        }
      }
    });

    return () => {
      socket.off('bands');
      socket.off('peak_frequencies');
      socket.off('connect');
      socket.off('disconnect');
      socket.off('connected');
      socket.off('error');
    };
  }, [alert]);

  const getStatusColor = () => {
    switch(connectionStatus) {
      case 'connected': return '#66BB6A';
      case 'streaming': return '#42A5F5';
      case 'connecting': return '#ffde59';
      case 'disconnected': return '#EF5350';
      case 'error': return '#EF5350';
      default: return '#9E9E9E';
    }
  };

  const getStatusText = () => {
    switch(connectionStatus) {
      case 'connected': return 'Connected to backend';
      case 'streaming': return `Streaming: ${streamInfo?.stream_name || 'EEG'} (${streamInfo?.sampling_rate || '?'} Hz)`;
      case 'connecting': return 'Connecting...';
      case 'disconnected': return 'Disconnected';
      case 'error': return 'Connection error';
      default: return 'Unknown';
    }
  };

  // Merge peak frequencies from separate event into bands data
  const mergedBands = bands ? {...bands, ...peakFreqs} : null;

  // Remove body margin/padding on mount to eliminate white border
  useEffect(() => {
    document.body.style.margin = '0';
    document.body.style.padding = '0';
    document.body.style.backgroundColor = '#000000';
    document.documentElement.style.margin = '0';
    document.documentElement.style.padding = '0';
    document.documentElement.style.backgroundColor = '#000000';
    return () => {
      document.body.style.margin = '';
      document.body.style.padding = '';
      document.body.style.backgroundColor = '';
      document.documentElement.style.margin = '';
      document.documentElement.style.padding = '';
      document.documentElement.style.backgroundColor = '';
    };
  }, []);

  return (
    <div style={{
      padding: '20px', 
      fontFamily:'sans-serif', 
      maxWidth: '2500px', 
      margin: '0 auto',
      background: 'linear-gradient(to bottom, #000000, #1800ad)',
      minHeight: '100vh',
      color: '#ffffff'
    }}>
      <h1 style={{
        color: '#ffde59', 
        marginTop: '20px', 
        marginBottom: '10px', 
        textAlign: 'center',
        fontSize: '72px',
        fontWeight: 'bold',
        letterSpacing: '2px',
        textShadow: '0 0 20px rgba(255, 222, 89, 0.5), 0 0 40px rgba(255, 222, 89, 0.3)',
        fontFamily: 'Arial, sans-serif'
      }}>Neurodoro</h1>
      <h2 style={{color: '#ffde59', marginTop: 0, marginBottom: '30px', fontSize: '20px', fontWeight: 'normal', textAlign: 'center'}}>The brain pause you always needed</h2>
      
      {/* Connection Status */}
      <div style={{
        padding: '10px 15px',
        marginBottom: 20,
        borderRadius: 5,
        backgroundColor: getStatusColor(),
        color: connectionStatus === 'connecting' ? '#1800ad' : 'white',
        fontWeight: 'bold'
      }}>
        Status: {getStatusText()}
      </div>

      {connectionStatus === 'connecting' && (
        <div style={{padding: 15, background: 'rgba(255, 222, 89, 0.2)', border: '1px solid #ffde59', borderRadius: 5, marginBottom: 20, color: '#ffffff'}}>
          <strong>Please connect your Blue Muse headset and start streaming in BlueMuse.</strong>
          <p style={{margin: '5px 0 0 0'}}>The application will automatically detect the stream once it's available.</p>
        </div>
      )}

      {mergedBands ? (
        <div style={{marginTop: 20}}>
          <h2 style={{color: '#ffde59', marginBottom: '15px'}}>Live Brainwave Frequencies</h2>
          <div style={{
            display: 'grid',
            gridTemplateColumns: 'repeat(auto-fit, minmax(200px, 1fr))',
            gap: '15px',
            marginTop: '15px'
          }}>
            <div style={{
              padding: '15px',
              background: 'rgba(100, 181, 246, 0.15)',
              borderRadius: '8px',
              border: '2px solid #64B5F6',
              color: '#ffffff'
            }}>
              <h3 style={{margin: '0 0 10px 0', color: '#90CAF9'}}>Delta (0.5-4 Hz)</h3>
              <p style={{fontSize: '24px', fontWeight: 'bold', margin: '5px 0', color: '#ffde59'}}>
                {typeof mergedBands.delta_peak_freq === 'number' && !isNaN(mergedBands.delta_peak_freq) ? `${mergedBands.delta_peak_freq.toFixed(2)} Hz` : 'N/A'}
              </p>
              <p style={{fontSize: '14px', color: '#E0E0E0', margin: '5px 0'}}>
                Rel: {mergedBands.delta_rel ? (mergedBands.delta_rel * 100).toFixed(2) : '0.00'}%
              </p>
            </div>
            
            <div style={{
              padding: '15px',
              background: 'rgba(186, 104, 200, 0.15)',
              borderRadius: '8px',
              border: '2px solid #BA68C8',
              color: '#ffffff'
            }}>
              <h3 style={{margin: '0 0 10px 0', color: '#CE93D8'}}>Theta (4-8 Hz)</h3>
              <p style={{fontSize: '24px', fontWeight: 'bold', margin: '5px 0', color: '#ffde59'}}>
                {typeof mergedBands.theta_peak_freq === 'number' && !isNaN(mergedBands.theta_peak_freq) ? `${mergedBands.theta_peak_freq.toFixed(2)} Hz` : 'N/A'}
              </p>
              <p style={{fontSize: '14px', color: '#E0E0E0', margin: '5px 0'}}>
                Rel: {mergedBands.theta_rel ? (mergedBands.theta_rel * 100).toFixed(2) : '0.00'}%
              </p>
            </div>
            
            <div style={{
              padding: '15px',
              background: 'rgba(255, 183, 77, 0.15)',
              borderRadius: '8px',
              border: '2px solid #FFB74D',
              color: '#ffffff'
            }}>
              <h3 style={{margin: '0 0 10px 0', color: '#FFCC80'}}>Alpha (8-12 Hz)</h3>
              <p style={{fontSize: '24px', fontWeight: 'bold', margin: '5px 0', color: '#ffde59'}}>
                {typeof mergedBands.alpha_peak_freq === 'number' && !isNaN(mergedBands.alpha_peak_freq) ? `${mergedBands.alpha_peak_freq.toFixed(2)} Hz` : 'N/A'}
              </p>
              <p style={{fontSize: '14px', color: '#E0E0E0', margin: '5px 0'}}>
                Rel: {mergedBands.alpha_rel ? (mergedBands.alpha_rel * 100).toFixed(2) : '0.00'}%
              </p>
            </div>
            
            <div style={{
              padding: '15px',
              background: mergedBands.beta_rel > (mergedBands.beta_threshold || 0) ? 'rgba(239, 83, 80, 0.2)' : 'rgba(129, 199, 132, 0.15)',
              borderRadius: '8px',
              border: `2px solid ${mergedBands.beta_rel > (mergedBands.beta_threshold || 0) ? '#EF5350' : '#81C784'}`,
              color: '#ffffff'
            }}>
              <h3 style={{margin: '0 0 10px 0', color: mergedBands.beta_rel > (mergedBands.beta_threshold || 0) ? '#FFCDD2' : '#A5D6A7'}}>
                Beta (12-30 Hz) {mergedBands.beta_rel > (mergedBands.beta_threshold || 0) ? '⚠️' : ''}
              </h3>
              <p style={{fontSize: '24px', fontWeight: 'bold', margin: '5px 0', color: '#ffde59'}}>
                {typeof mergedBands.beta_peak_freq === 'number' && !isNaN(mergedBands.beta_peak_freq) ? `${mergedBands.beta_peak_freq.toFixed(2)} Hz` : 'N/A'}
              </p>
              <p style={{fontSize: '14px', color: '#E0E0E0', margin: '5px 0'}}>
                Rel: {mergedBands.beta_rel ? (mergedBands.beta_rel * 100).toFixed(2) : '0.00'}%
              </p>
              {mergedBands.beta_threshold && (
                <p style={{fontSize: '12px', color: '#E0E0E0', margin: '5px 0'}}>
                  Threshold: {(mergedBands.beta_threshold * 100).toFixed(2)}%
                </p>
              )}
            </div>
            
            <div style={{
              padding: '15px',
              background: 'rgba(236, 64, 122, 0.15)',
              borderRadius: '8px',
              border: '2px solid #EC407A',
              color: '#ffffff'
            }}>
              <h3 style={{margin: '0 0 10px 0', color: '#F48FB1'}}>Gamma (30-45 Hz)</h3>
              <p style={{fontSize: '24px', fontWeight: 'bold', margin: '5px 0', color: '#ffde59'}}>
                {typeof mergedBands.gamma_peak_freq === 'number' && !isNaN(mergedBands.gamma_peak_freq) ? `${mergedBands.gamma_peak_freq.toFixed(2)} Hz` : 'N/A'}
              </p>
              <p style={{fontSize: '14px', color: '#E0E0E0', margin: '5px 0'}}>
                Rel: {mergedBands.gamma_rel ? (mergedBands.gamma_rel * 100).toFixed(2) : '0.00'}%
              </p>
            </div>
          </div>
          
          {mergedBands.beta_threshold ? (
            <p style={{marginTop: '20px', padding: '10px', background: 'rgba(255, 255, 255, 0.1)', borderRadius: '5px', color: '#ffffff'}}>
              <strong>Calibration Status:</strong> Complete | Beta Threshold: {(mergedBands.beta_threshold * 100).toFixed(2)}%
            </p>
          ) : (
            <p style={{marginTop: '20px', padding: '10px', background: 'rgba(255, 222, 89, 0.2)', borderRadius: '5px', color: '#ffffff'}}>
              <strong>Calibration Status:</strong> In progress... (30 seconds)
            </p>
          )}
        </div>
      ) : connectionStatus === 'streaming' ? (
        <div style={{marginTop: 20, padding: 20, background: 'rgba(100, 181, 246, 0.15)', borderRadius: 5, color: '#ffffff'}}>
          <p>Waiting for band power data... (Calibration in progress)</p>
        </div>
      ) : null}

      {/* Popup Modal for Alert */}
      {showPopup && (
        <div style={{
          position: 'fixed',
          top: 0,
          left: 0,
          right: 0,
          bottom: 0,
          backgroundColor: 'rgba(0, 0, 0, 0.8)',
          display: 'flex',
          justifyContent: 'center',
          alignItems: 'center',
          zIndex: 1000
        }} onClick={() => setShowPopup(false)}>
          <div style={{
            backgroundColor: '#1800ad',
            padding: '30px 40px',
            borderRadius: 10,
            boxShadow: '0 4px 20px rgba(0,0,0,0.5)',
            maxWidth: '400px',
            textAlign: 'center',
            border: '2px solid #ffde59',
            color: '#ffffff'
          }} onClick={(e) => e.stopPropagation()}>
            <h2 style={{color: '#ffde59', marginTop: 0}}>⚠️ Take a Break!</h2>
            <p style={{fontSize: '18px', lineHeight: '1.6', color: '#ffffff'}}>
              Your beta waves have been consistently high for the past {CONSISTENT_THRESHOLD_SECONDS >= 60 ? `${Math.floor(CONSISTENT_THRESHOLD_SECONDS / 60)} minute${Math.floor(CONSISTENT_THRESHOLD_SECONDS / 60) > 1 ? 's' : ''}` : `${CONSISTENT_THRESHOLD_SECONDS} second${CONSISTENT_THRESHOLD_SECONDS > 1 ? 's' : ''}`}.
              This may indicate increased stress or mental fatigue.
            </p>
            <p style={{fontSize: '14px', color: '#E0E0E0', marginTop: '15px'}}>
              Consider taking a short break from studying to rest your mind.
            </p>
            <button 
              onClick={() => setShowPopup(false)}
              style={{
                marginTop: '20px',
                padding: '10px 30px',
                fontSize: '16px',
                backgroundColor: '#ffde59',
                color: '#1800ad',
                border: 'none',
                borderRadius: 5,
                cursor: 'pointer',
                fontWeight: 'bold'
              }}
            >
              Dismiss
            </button>
          </div>
        </div>
      )}

      {/* Inline alert indicator (less intrusive) */}
      {alert && !showPopup && (
        <div style={{
          marginTop: 20,
          padding: 15,
          background: 'rgba(239, 83, 80, 0.2)',
          border: '2px solid #EF5350',
          borderRadius: 5,
          color: '#ffffff'
        }}>
          <strong>⚠️ High sustained beta detected — Consider taking a break</strong>
          <button 
            onClick={() => setShowPopup(true)}
            style={{
              marginLeft: 10,
              padding: '5px 15px',
              backgroundColor: '#ffde59',
              color: '#1800ad',
              border: 'none',
              borderRadius: 3,
              cursor: 'pointer',
              fontWeight: 'bold'
            }}
          >
            Show Details
          </button>
        </div>
      )}

      {/* Team Logo Section */}
      <div style={{
        marginTop: '60px',
        padding: '40px 20px',
        textAlign: 'center',
        width: '100%'
      }}>
        <img 
          src="/Team-use-logo.png" 
          alt="Team Logo" 
          style={{
            maxWidth: '200px',
            maxHeight: '200px',
            display: 'block',
            margin: '0 auto'
          }}
        />
      </div>
    </div>
  );
}

export default App;
