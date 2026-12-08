#                _
#               | |
#   _____      _| | _____  ___ _ __
#  / __\ \ /\ / / |/ / _ \/ _ \ '_ \
#  \__ \\ V  V /|   <  __/  __/ |_) |
#  |___/ \_/\_/ |_|\_\___|\___| .__/
#                             | |
#                             |_|
# https://github.com/swkeep

"""MicroPython code we are going to run on the board."""

MOUNT_SD_SCRIPT = (
    "import machine, os, sdcard\n"
    "try:\n"
    " os.mkdir(%(path)r)\n"
    "except Exception:\n"
    " pass\n"
    "spi=machine.SPI(%(spi)d, %(freq)d, sck=machine.Pin(%(sck)d), mosi=machine.Pin(%(mosi)d), "
    "miso=machine.Pin(%(miso)d))\n"
    "sd=sdcard.SDCard(spi=spi, cs=machine.Pin(%(cs)d, machine.Pin.OUT), baudrate=%(freq)d, "
    "crc16_function=None)\n"
    "try:\n"
    " vfs=os.VfsFat(sd)\n"
    "except AttributeError:\n"
    " vfs=sd\n"
    "os.mount(vfs, %(path)r)\n"
    "os.listdir(%(path)r)\n"
    "print('mounted')\n"
)

UNMOUNT_SD_SCRIPT = (
    "import os\n"
    "try:\n"
    " os.umount(%(path)r)\n"
    "except Exception:\n"
    " pass\n"
    "try:\n"
    " os.rmdir(%(path)r)\n"
    "except Exception:\n"
    " pass\n"
    "print('unmounted')\n"
)

MOVE_SCRIPT = (
    "import errno, os\n"
    "_s=%r\n"
    "_d=%r\n"
    "try:\n"
    " os.stat(_d)\n"
    "except OSError as _e:\n"
    " if not _e.args or _e.args[0]!=errno.ENOENT: raise\n"
    "else:\n"
    " raise OSError('Destination already exists: '+_d)\n"
    "def _dir(p):\n"
    " try:\n"
    "  os.listdir(p)\n"
    "  return True\n"
    " except Exception:\n"
    "  return False\n"
    "def _copy(a, b):\n"
    " if _dir(a):\n"
    "  try:\n"
    "   os.mkdir(b)\n"
    "  except Exception:\n"
    "   pass\n"
    "  for _n in os.listdir(a):\n"
    "   _copy(a+'/'+_n, b+'/'+_n)\n"
    " else:\n"
    "  _i=open(a,'rb')\n"
    "  _o=open(b,'wb')\n"
    "  while True:\n"
    "   _c=_i.read(512)\n"
    "   if not _c:\n"
    "    break\n"
    "   _o.write(_c)\n"
    "  _i.close()\n"
    "  _o.close()\n"
    "def _rm(p):\n"
    " if _dir(p):\n"
    "  for _n in os.listdir(p):\n"
    "   _rm(p+'/'+_n)\n"
    "  os.rmdir(p)\n"
    " else:\n"
    "  os.remove(p)\n"
    "try:\n"
    " os.rename(_s, _d)\n"
    " print('renamed')\n"
    "except Exception:\n"
    " _copy(_s, _d)\n"
    " _rm(_s)\n"
    " print('copied')\n"
)

WRITE_PROLOGUE = (
    "import ubinascii\n"
    "try:\n"
    " import zlib\n"
    "except Exception:\n"
    " zlib=None\n"
)
