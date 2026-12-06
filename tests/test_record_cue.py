"""Startton der Spracheingabe (backend/speech.py)."""
from unittest import mock

import numpy as np

from backend import speech


def test_cue_is_short_soft_and_follows_the_volume():
    cue = speech.record_cue()
    assert cue.dtype == np.float32
    assert 0.1 < len(cue) / speech.CUE_SAMPLE_RATE < 0.3
    assert abs(cue[0]) < 0.01 and abs(cue[-1]) < 0.01       # ein- und ausgeblendet: kein Knacken
    assert np.max(np.abs(cue)) <= speech.CUE_LEVEL + 1e-6
    assert np.max(np.abs(speech.record_cue(0.5))) < np.max(np.abs(cue))
    assert np.max(np.abs(speech.record_cue(9))) <= speech.CUE_LEVEL * 1.5 + 1e-6


def test_cue_waits_until_played_and_never_raises():
    with mock.patch("sounddevice.play") as play:
        speech.play_record_cue(1.0)
        assert play.call_args.kwargs == {"blocking": True}
        speech.play_record_cue(0)                             # stumm: gar nicht abspielen
        assert play.call_count == 1
        play.side_effect = RuntimeError("kein Ausgabegerät")
        speech.play_record_cue(1.0)                           # nur ins Log
