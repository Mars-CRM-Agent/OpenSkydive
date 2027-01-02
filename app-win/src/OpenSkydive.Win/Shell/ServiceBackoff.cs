namespace OpenSkydive.Win.Shell;

/// <summary>
/// Tracks exponential restart back-off and ensures only one scheduled restart is active at a time,
/// preventing concurrent retry loops from flooding service-host.log when the service fails to start.
/// </summary>
public sealed class ServiceBackoff
{
    public const double InitialDelaySec = 2.0;
    public const double MaxDelaySec = 60.0;
    public const double CleanRestartDelaySec = 0.3;

    private readonly object _gate = new();
    private double _delaySec = InitialDelaySec;
    private bool _becameHealthy;
    private bool _retryScheduled;
    private bool _retryInFlight;
    private long _generation;

    public bool RetryScheduled
    {
        get { lock (_gate) return _retryScheduled; }
    }

    public bool RetryActive
    {
        get { lock (_gate) return _retryScheduled || _retryInFlight; }
    }

    public double CurrentDelaySec
    {
        get { lock (_gate) return _delaySec; }
    }

    public void MarkSpawned()
    {
        lock (_gate)
        {
            _becameHealthy = false;
            _retryScheduled = false;
            _retryInFlight = false;
            _generation++;
        }
    }

    public void MarkHealthy()
    {
        lock (_gate)
        {
            _becameHealthy = true;
            _delaySec = InitialDelaySec;
            _retryScheduled = false;
            _retryInFlight = false;
        }
    }

    public void Reset()
    {
        lock (_gate)
        {
            _delaySec = InitialDelaySec;
            _becameHealthy = false;
            _retryScheduled = false;
            _retryInFlight = false;
            _generation++;
        }
    }

    public (double DelaySec, long Token) NextExitDelay(int exitCode)
    {
        lock (_gate)
        {
            _retryScheduled = true;
            _retryInFlight = false;
            var token = ++_generation;
            if (exitCode == 0 && _becameHealthy) return (CleanRestartDelaySec, token);
            var delay = _delaySec;
            _delaySec = Math.Min(_delaySec * 2.0, MaxDelaySec);
            return (delay, token);
        }
    }

    public bool BeginRetry(long token)
    {
        lock (_gate)
        {
            if (!_retryScheduled || token != _generation) return false;
            _retryScheduled = false;
            _retryInFlight = true;
            return true;
        }
    }

    public void EndRetry(long token)
    {
        lock (_gate)
        {
            if (token == _generation) _retryInFlight = false;
        }
    }

    public bool Consume(long token) => BeginRetry(token);
}
