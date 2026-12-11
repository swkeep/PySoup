import unittest

from backend.device import Device


class FakePort:
    is_open = True

    def __init__(self):
        self.writes = []

    def write(self, data):
        self.writes.append(data)


class DeviceShellInputTests(unittest.TestCase):
    def setUp(self):
        self.device = Device()
        self.device.port = FakePort()

    def test_input_line_uses_utf8_and_carriage_return(self):
        self.device.send_input_line("café")
        self.assertEqual(self.device.port.writes, ["café".encode("utf-8") + b"\r"])

    def test_input_rejects_newlines_and_control_terminators(self):
        for value in ("a\nb", "a\rb", "a\x04b", "a\x00b"):
            with self.subTest(value=value), self.assertRaisesRegex(ValueError, "one line"):
                self.device.send_input_line(value)

    def test_interrupt_sends_keyboard_interrupt_sequence(self):
        self.device.interrupt()
        self.assertEqual(self.device.port.writes, [b"\x03\x03", b"\x01"])


if __name__ == "__main__":
    unittest.main()
