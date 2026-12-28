namespace RI.DesktopHost;

// Meter source samples once. Integer energy and peak can be merged losslessly
// when a long file outgrows the initial 2 ms buckets. Serialize only at the end.
internal sealed class CutWaveform
{
    private const int Limit = 65536;
    private readonly int _channels;
    private readonly long[] _energy;
    private readonly int[] _peaks;
    private int _samples;
    private int _stride = 96;
    private int _count;

    internal CutWaveform(int channels)
    {
        _channels = channels;
        _energy = new long[Limit * channels];
        _peaks = new int[Limit * channels];
    }

    internal void Add(ReadOnlySpan<short> data)
    {
        var index = _count * _channels;
        for (var i = 0; i < data.Length; i += _channels)
        {
            for (var ch = 0; ch < _channels; ch++)
            {
                var sample = (int)data[i + ch];
                _energy[index + ch] += sample * sample;
                _peaks[index + ch] = Math.Max(_peaks[index + ch], Math.Abs(sample));
            }
            if (++_samples != _stride) continue;
            _samples = 0;
            if (++_count == Limit) Reduce();
            index = _count * _channels;
        }
    }

    private void Reduce()
    {
        _stride *= 2;
        _count /= 2;
        var n = _count * _channels;
        for (var i = 0; i < n; i++)
        {
            var a = 2 * i - i % _channels;
            _energy[i] = _energy[a] + _energy[a + _channels];
            _peaks[i] = Math.Max(_peaks[a], _peaks[a + _channels]);
        }
        Array.Clear(_energy, n, n);
        Array.Clear(_peaks, n, n);
    }

    internal byte[] Pack()
    {
        // 8-bit square-root coding keeps quiet tails visible. The renderer
        // converts back to linear units before calculating any gain.
        static byte Encode(double amplitude) => (byte)Math.Round(255 * Math.Sqrt(amplitude / 32768));
        var data = new byte[(_count + (_samples == 0 ? 0 : 1)) * _channels * 2];
        for (var i = 0; i < data.Length / 2; i++)
        {
            var length = i < _count * _channels ? _stride : _samples;
            data[2 * i] = Encode(Math.Sqrt(_energy[i] / (double)length));
            data[2 * i + 1] = Encode(_peaks[i]);
        }
        return data;
    }

    internal int Stride => _stride;
}
