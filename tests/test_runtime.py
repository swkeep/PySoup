import threading
import unittest
from concurrent.futures import ThreadPoolExecutor
from unittest.mock import patch

from backend.runtime import Workbench


class ConcurrentFakeDevice:
    def __init__(self, transfers=None, barrier=None, fail_connect=False):
        self.transfers = transfers
        self.barrier = barrier
        self.fail_connect = fail_connect
        self.port = None
        self.port_name = ""
        self.transport = ""
        self.session = 0

    @property
    def connected(self):
        return self.port is not None

    def connect(self, port_name, baud):
        self.port_name = port_name
        self.transport = "serial"
        self.port = object()
        self.barrier.wait(timeout=3)
        if self.fail_connect:
            raise RuntimeError("simulated connection failure")

    def disconnect(self):
        self.port = None


class WorkbenchConnectionTests(unittest.TestCase):
    def _run_concurrent_connects(self, addresses, fail_first=False):
        barrier = threading.Barrier(2)
        devices = []
        factory_lock = threading.Lock()

        def make_device(transfers=None):
            with factory_lock:
                device = ConcurrentFakeDevice(
                    transfers, barrier, fail_connect=fail_first and not devices
                )
                devices.append(device)
            return device

        state = Workbench()
        with patch("backend.runtime.Device", side_effect=make_device):
            with ThreadPoolExecutor(max_workers=2) as pool:
                futures = [pool.submit(state.connect, "serial", address) for address in addresses]
                outcomes = []
                for future in futures:
                    try:
                        outcomes.append(future.result(timeout=5))
                    except RuntimeError as error:
                        outcomes.append(error)
        return state, devices, outcomes

    def test_concurrent_connects_to_same_port_reuse_one_live_session(self):
        state, devices, sessions = self._run_concurrent_connects(["COM7", "COM7"])
        self.assertEqual(len(state.sessions), 1)
        self.assertEqual(sum(device.connected for device in devices), 1)
        self.assertIs(sessions[0], sessions[1])

    def test_failed_competing_connection_does_not_disrupt_successful_session(self):
        state, devices, outcomes = self._run_concurrent_connects(
            ["COM7", "COM7"], fail_first=True
        )
        successful = [item for item in outcomes if not isinstance(item, Exception)]
        failures = [item for item in outcomes if isinstance(item, RuntimeError)]
        self.assertEqual(len(successful), 1)
        self.assertEqual(len(failures), 1)
        self.assertEqual(len(state.sessions), 1)
        self.assertEqual(sum(device.connected for device in devices), 1)

    def test_simultaneous_connections_to_different_ports_are_preserved(self):
        state, devices, sessions = self._run_concurrent_connects(["COM7", "COM8"])
        self.assertEqual(len(state.sessions), 2)
        self.assertEqual(sum(device.connected for device in devices), 2)
        self.assertNotEqual(sessions[0].id, sessions[1].id)


if __name__ == "__main__":
    unittest.main()
