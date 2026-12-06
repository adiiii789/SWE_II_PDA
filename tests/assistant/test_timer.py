"""Timer und Pomodoro (backend/assistant/skills/timer.py)."""
import unittest

from backend.assistant.skills.timer import TimerService, TimerTools


class FakeHandle:
    def __init__(self, seconds, action):
        self.seconds, self.action, self.cancelled = seconds, action, False

    def cancel(self):
        self.cancelled = True


class TimerTest(unittest.TestCase):
    def setUp(self):
        self.now = 1000.0
        self.handles = []
        self.notes = []

        def schedule(seconds, action):
            handle = FakeHandle(seconds, action)
            self.handles.append(handle)
            return handle

        self.service = TimerService(lambda reply, title: self.notes.append((reply, title)),
                                    clock=lambda: self.now, schedule=schedule)
        self.tools = TimerTools(lambda: self.service)

    def test_start_status_and_expire(self):
        result = self.tools.call_tool("timer_start", {"minutes": 0.5, "seconds": 5, "label": "Tee",
                                                      "done_message": "Der Tee ist fertig."})
        self.assertIn("Tee", result.content)
        self.assertEqual(result.view.template, "timer")
        self.assertEqual(self.handles[0].seconds, 35)
        self.now += 10
        self.assertIn("0:25 left", self.tools.call_tool("timer_status", {}).content)
        self.handles[0].action()
        reply, title = self.notes[0]
        self.assertEqual((reply.text, title), ("Der Tee ist fertig.", "⏰ Tee"))
        self.assertIsNone(reply.view)
        self.assertEqual(self.tools.call_tool("timer_status", {}).content, "No timer is running.")

    def test_same_label_gets_number_and_cancel(self):
        self.tools.call_tool("timer_start", {"minutes": 1, "done_message": "a"})
        self.tools.call_tool("timer_start", {"minutes": 2, "done_message": "b"})
        self.assertEqual([t.label for t in self.service.running()], ["Timer", "Timer 2"])
        self.assertIn("Timer 2", self.tools.call_tool("timer_cancel", {"label": "timer 2"}).content)
        self.assertTrue(self.handles[1].cancelled)
        self.handles[1].action()   # gestoppt - meldet sich nicht
        self.assertEqual(self.notes, [])
        self.tools.call_tool("timer_cancel", {})
        self.assertEqual(self.service.running(), [])
        self.assertIn("No matching", self.tools.call_tool("timer_cancel", {}).content)

    def test_invalid(self):
        self.assertTrue(self.tools.call_tool("timer_start", {"minutes": 0, "done_message": "x"}).is_error)
        self.assertTrue(self.tools.call_tool("timer_start", {"minutes": "viel", "done_message": "x"}).is_error)
        self.assertTrue(self.tools.call_tool("pomodoro_start", {"rounds": 99}).is_error)
        self.assertTrue(self.tools.call_tool("nope", {}).is_error)

    def test_pomodoro_alternates_and_ends(self):
        self.tools.call_tool("pomodoro_start", {"work_minutes": 25, "break_minutes": 5, "rounds": 2})
        self.assertEqual(self.handles[-1].seconds, 25 * 60)
        self.handles[-1].action()   # Arbeit 1 fertig -> Pause
        self.assertIn("Pause", self.notes[-1][0].text)
        self.assertEqual(self.service.running()[0].phase, "Pause")
        self.handles[-1].action()   # Pause fertig -> Runde 2
        self.assertIn("Runde 2", self.notes[-1][0].text)
        self.handles[-1].action()   # letzte Arbeit fertig
        self.assertIn("Geschafft", self.notes[-1][0].text)
        self.assertEqual(self.service.running(), [])

    def test_tools_listed(self):
        self.assertEqual([t.name for t in self.tools.list_tools()],
                         ["timer_start", "timer_status", "timer_cancel", "pomodoro_start"])


if __name__ == "__main__":
    unittest.main()
