// ============================================================
// arduino_blocks.js — Standard Blockly Blocks in English
// Classic Blockly standard styling matching https://www.blockly.com
// ============================================================

Blockly.defineBlocksWithJsonArray([

  // ── SETUP & LOOP ──────────────────────────────────────────
  {
    "type": "arduino_setup",
    "message0": "setup %1 %2",
    "args0": [
      { "type": "input_dummy" },
      { "type": "input_statement", "name": "SETUP_CODE" }
    ],
    "colour": 180,
    "tooltip": "Code inside this block runs once when the Arduino starts.",
    "helpUrl": "",
    "deletable": false
  },

  {
    "type": "arduino_loop",
    "message0": "loop %1 %2",
    "args0": [
      { "type": "input_dummy" },
      { "type": "input_statement", "name": "LOOP_CODE" }
    ],
    "colour": 195,
    "tooltip": "Code inside this block runs repeatedly forever.",
    "helpUrl": "",
    "deletable": false
  },

  // ── MOTORS & ACTUATORS ────────────────────────────────────
  {
    "type": "motor_dc",
    "message0": "DC motor  IN1 pin %1  IN2 pin %2  ENA pin %3",
    "args0": [
      { "type": "field_number", "name": "PIN_IN1", "value": 7, "min": 0, "max": 13 },
      { "type": "field_number", "name": "PIN_IN2", "value": 8, "min": 0, "max": 13 },
      { "type": "field_number", "name": "PIN_ENA", "value": 9, "min": 0, "max": 13 }
    ],
    "message1": "direction %1 speed %2",
    "args1": [
      {
        "type": "field_dropdown",
        "name": "DIRECTION",
        "options": [
          ["forward", "FORWARD"],
          ["backward", "BACKWARD"],
          ["stop", "STOP"]
        ]
      },
      { "type": "field_number", "name": "SPEED", "value": 200, "min": 0, "max": 255 }
    ],
    "previousStatement": null,
    "nextStatement": null,
    "colour": 20,
    "tooltip": "Control DC motor with L298N driver. IN1/IN2 set direction, ENA sets PWM speed (0-255).",
    "helpUrl": ""
  },

  // ── DIGITAL WRITE ─────────────────────────────────────────
  {
    "type": "digital_write",
    "message0": "digital write pin %1 to %2",
    "args0": [
      { "type": "input_value", "name": "PIN", "check": ["int", "Number"] },
      {
        "type": "field_dropdown",
        "name": "VALUE",
        "options": [
          ["HIGH", "HIGH"],
          ["LOW", "LOW"]
        ]
      }
    ],
    "inputsInline": true,
    "previousStatement": null,
    "nextStatement": null,
    "colour": 30,
    "tooltip": "Write a HIGH or LOW value to a digital pin.",
    "helpUrl": ""
  },

  // ── DIGITAL READ ──────────────────────────────────────────
  {
    "type": "digital_read",
    "message0": "digital read pin %1",
    "args0": [
      { "type": "input_value", "name": "PIN", "check": ["int", "Number"] }
    ],
    "inputsInline": true,
    "output": "Number",
    "colour": 60,
    "tooltip": "Read the value from a digital pin (HIGH or LOW).",
    "helpUrl": ""
  },

  // ── PIN SELECT (DIGITAL 0-13 & ANALOG A0-A5) ──────────────
  {
    "type": "pin_digital",
    "message0": "%1",
    "args0": [
      {
        "type": "field_dropdown",
        "name": "PIN",
        "options": [
          ["0", "0"],
          ["1", "1"],
          ["2", "2"],
          ["3", "3"],
          ["4", "4"],
          ["5", "5"],
          ["6", "6"],
          ["7", "7"],
          ["8", "8"],
          ["9", "9"],
          ["10", "10"],
          ["11", "11"],
          ["12", "12"],
          ["13", "13"],
          ["A0", "A0"],
          ["A1", "A1"],
          ["A2", "A2"],
          ["A3", "A3"],
          ["A4", "A4"],
          ["A5", "A5"]
        ]
      }
    ],
    "output": ["int", "Number"],
    "colour": 60,
    "tooltip": "Pilih pin Arduino (Pin digital 0-13 atau pin analog A0-A5 sebagai digital I/O).",
    "helpUrl": ""
  },

  // ── DIGITAL LEVEL (HIGH / LOW) ────────────────────────────
  {
    "type": "digital_level",
    "message0": "%1",
    "args0": [
      {
        "type": "field_dropdown",
        "name": "VALUE",
        "options": [
          ["HIGH", "HIGH"],
          ["LOW", "LOW"]
        ]
      }
    ],
    "output": ["Number", "Boolean", "int"],
    "colour": 60,
    "tooltip": "Konstanta status pin digital: HIGH (1 / Aktif) atau LOW (0 / Mati). Dapat digunakan pada blok logika pembanding.",
    "helpUrl": ""
  },

  // ── ANALOG READ ───────────────────────────────────────────
  {
    "type": "analog_read",
    "message0": "analog read pin %1",
    "args0": [
      {
        "type": "field_dropdown",
        "name": "PIN",
        "options": [
          ["A0", "A0"],
          ["A1", "A1"],
          ["A2", "A2"],
          ["A3", "A3"],
          ["A4", "A4"],
          ["A5", "A5"],
          ["A6", "A6"],
          ["A7", "A7"]
        ]
      }
    ],
    "output": "Number",
    "colour": 60,
    "tooltip": "Read analog value from pins A0-A7 (returns integer 0 to 1023).",
    "helpUrl": ""
  },

  // ── ANALOG WRITE (PWM) ────────────────────────────────────
  {
    "type": "analog_write",
    "message0": "analog write pin %1 value %2",
    "args0": [
      {
        "type": "field_dropdown",
        "name": "PIN",
        "options": [
          ["3 (PWM)", "3"],
          ["5 (PWM)", "5"],
          ["6 (PWM)", "6"],
          ["9 (PWM)", "9"],
          ["10 (PWM)", "10"],
          ["11 (PWM)", "11"]
        ]
      },
      { "type": "input_value", "name": "VALUE" }
    ],
    "previousStatement": null,
    "nextStatement": null,
    "colour": 30,
    "tooltip": "Writes an analog value (PWM wave, 0-255) to a PWM-enabled pin.",
    "helpUrl": ""
  },

  // ── SERVO ─────────────────────────────────────────────────
  {
    "type": "servo_write",
    "message0": "set servo pin %1 to angle %2 °",
    "args0": [
      { "type": "field_number", "name": "PIN", "value": 9, "min": 0, "max": 13 },
      { "type": "field_number", "name": "ANGLE", "value": 90, "min": 0, "max": 180 }
    ],
    "previousStatement": null,
    "nextStatement": null,
    "colour": 45,
    "tooltip": "Set servo shaft to a specific angle (0-180 degrees). Automatically includes Servo.h.",
    "helpUrl": ""
  },

  // ── DELAY ─────────────────────────────────────────────────
  {
    "type": "delay_ms",
    "message0": "wait %1 ms",
    "args0": [
      { "type": "field_number", "name": "DURATION", "value": 1000, "min": 0 }
    ],
    "previousStatement": null,
    "nextStatement": null,
    "colour": 120,
    "tooltip": "Pause the program for the given amount of time in milliseconds.",
    "helpUrl": ""
  },

  // ── PIN MODE ──────────────────────────────────────────────
  {
    "type": "pin_mode",
    "message0": "set pin %1 mode to %2",
    "args0": [
      { "type": "input_value", "name": "PIN", "check": ["int", "Number"] },
      {
        "type": "field_dropdown",
        "name": "MODE",
        "options": [
          ["OUTPUT", "OUTPUT"],
          ["INPUT", "INPUT"],
          ["INPUT_PULLUP", "INPUT_PULLUP"]
        ]
      }
    ],
    "inputsInline": true,
    "previousStatement": null,
    "nextStatement": null,
    "colour": 180,
    "tooltip": "Configure the specified pin to behave as an input or an output.",
    "helpUrl": ""
  },

  // ── SERIAL BEGIN ──────────────────────────────────────────
  {
    "type": "serial_begin",
    "message0": "Serial.begin baud rate %1",
    "args0": [
      {
        "type": "field_dropdown",
        "name": "BAUD",
        "options": [
          ["9600", "9600"],
          ["115200", "115200"],
          ["57600", "57600"],
          ["38400", "38400"],
          ["19200", "19200"],
          ["4800", "4800"],
          ["2400", "2400"],
          ["1200", "1200"],
          ["300", "300"]
        ]
      }
    ],
    "previousStatement": null,
    "nextStatement": null,
    "colour": 160,
    "tooltip": "Initializes serial communication at the specified baud rate (bits per second).",
    "helpUrl": ""
  },

  // ── SERIAL PRINTLN ────────────────────────────────────────
  {
    "type": "serial_print",
    "message0": "Serial println %1",
    "args0": [
      { "type": "input_value", "name": "TEXT" }
    ],
    "previousStatement": null,
    "nextStatement": null,
    "colour": 160,
    "tooltip": "Prints data to the serial port as human-readable ASCII text followed by a newline.",
    "helpUrl": ""
  },

  // ── SERIAL PRINT (NO NEWLINE) ─────────────────────────────
  {
    "type": "serial_print_inline",
    "message0": "Serial print %1",
    "args0": [
      { "type": "input_value", "name": "TEXT" }
    ],
    "previousStatement": null,
    "nextStatement": null,
    "colour": 160,
    "tooltip": "Prints data to the serial port as human-readable ASCII text without a trailing newline.",
    "helpUrl": ""
  },

  // ── SERIAL AVAILABLE (STATEMENT CONTAINER) ────────────────
  {
    "type": "serial_available_do",
    "message0": "if Serial.available() > 0 %1 %2",
    "args0": [
      { "type": "input_dummy" },
      { "type": "input_statement", "name": "DO" }
    ],
    "previousStatement": null,
    "nextStatement": null,
    "colour": 160,
    "tooltip": "Executes enclosed blocks when data is available to read from the serial buffer (Serial.available() > 0).",
    "helpUrl": ""
  },

  // ── SERIAL AVAILABLE (VALUE) ──────────────────────────────
  {
    "type": "serial_available",
    "message0": "Serial.available()",
    "output": "Number",
    "colour": 160,
    "tooltip": "Returns the number of bytes available for reading from the serial port buffer.",
    "helpUrl": ""
  },

  // ── SERIAL READ (BYTE / CHAR) ─────────────────────────────
  {
    "type": "serial_read",
    "message0": "Serial.read()",
    "output": null,
    "colour": 160,
    "tooltip": "Reads the first incoming byte of serial data as a character/integer.",
    "helpUrl": ""
  },

  // ── SERIAL READ STRING ────────────────────────────────────
  {
    "type": "serial_read_string",
    "message0": "Serial.readString()",
    "output": "String",
    "colour": 160,
    "tooltip": "Reads characters from the serial buffer into a String.",
    "helpUrl": ""
  },

  // ── SERIAL PARSE INT ──────────────────────────────────────
  {
    "type": "serial_parse_int",
    "message0": "Serial.parseInt()",
    "output": "Number",
    "colour": 160,
    "tooltip": "Looks for the next valid integer in the incoming serial stream.",
    "helpUrl": ""
  },

  // ── TEXT STRING ───────────────────────────────────────────
  {
    "type": "text_string",
    "message0": "\" %1 \"",
    "args0": [
      { "type": "field_input", "name": "TEXT", "text": "Hello Arduino" }
    ],
    "output": "String",
    "colour": 160,
    "tooltip": "A text string.",
    "helpUrl": ""
  },

  // ── CHAR CHARACTER ────────────────────────────────────────
  {
    "type": "char_character",
    "message0": "' %1 '",
    "args0": [
      { "type": "field_input", "name": "CHAR", "text": "A" }
    ],
    "output": "char",
    "colour": 160,
    "tooltip": "A single character literal.",
    "helpUrl": ""
  },

  // ── TEXT JOIN SIMPLE ───────────────────────────────────────
  {
    "type": "text_join_simple",
    "message0": "join %1 %2",
    "args0": [
      { "type": "input_value", "name": "A" },
      { "type": "input_value", "name": "B" }
    ],
    "inputsInline": true,
    "output": "String",
    "colour": 160,
    "tooltip": "Menggabungkan dua teks atau variabel menjadi satu teks.",
    "helpUrl": ""
  },

  // ── COMPARISON OPERATOR ───────────────────────────────────
  {
    "type": "compare_op",
    "message0": "%1 %2 %3",
    "args0": [
      { "type": "input_value", "name": "A" },
      {
        "type": "field_dropdown",
        "name": "OP",
        "options": [
          ["=", "=="],
          ["≠", "!="],
          ["<", "<"],
          [">", ">"],
          ["≤", "<="],
          ["≥", ">="]
        ]
      },
      { "type": "input_value", "name": "B" }
    ],
    "inputsInline": true,
    "output": "Boolean",
    "colour": 210,
    "tooltip": "Return true if both inputs match the comparison.",
    "helpUrl": ""
  },

  // ── MATH OPERATOR ─────────────────────────────────────────
  {
    "type": "math_op",
    "message0": "%1 %2 %3",
    "args0": [
      { "type": "input_value", "name": "A", "check": "Number" },
      {
        "type": "field_dropdown",
        "name": "OP",
        "options": [
          ["+", "+"],
          ["-", "-"],
          ["×", "*"],
          ["÷", "/"],
          ["%", "%"]
        ]
      },
      { "type": "input_value", "name": "B", "check": "Number" }
    ],
    "inputsInline": true,
    "output": "Number",
    "colour": 230,
    "tooltip": "Return the result of the arithmetic operation.",
    "helpUrl": ""
  },

  // ── NUMBER ────────────────────────────────────────────────
  {
    "type": "math_number",
    "message0": "%1",
    "args0": [
      { "type": "field_number", "name": "NUM", "value": 0 }
    ],
    "output": "Number",
    "colour": 230,
    "tooltip": "A number.",
    "helpUrl": ""
  },

  // ── BOOLEAN ───────────────────────────────────────────────
  {
    "type": "logic_boolean",
    "message0": "%1",
    "args0": [
      {
        "type": "field_dropdown",
        "name": "BOOL",
        "options": [
          ["true", "true"],
          ["false", "false"]
        ]
      }
    ],
    "output": "Boolean",
    "colour": 210,
    "tooltip": "Returns either true or false.",
    "helpUrl": ""
  },

  // ── COMMENT / NOTES (TINKERCAD STYLE) ────────────────────
  {
    "type": "comment_block",
    "message0": "// %1",
    "args0": [
      {
        "type": "field_input",
        "name": "COMMENT",
        "text": "Catatan penjelasan singkat..."
      }
    ],
    "previousStatement": null,
    "nextStatement": null,
    "colour": "#78909c",
    "tooltip": "Catatan / komentar program (seperti di Tinkercad). Diabaikan oleh mikrokontroler dan tidak memakan memori Flash/RAM.",
    "helpUrl": ""
  },

  {
    "type": "comment_group_block",
    "message0": "// Catatan: %1 %2",
    "args0": [
      {
        "type": "field_input",
        "name": "COMMENT",
        "text": "Kelompok blok untuk fungsi ini..."
      },
      { "type": "input_statement", "name": "DO" }
    ],
    "previousStatement": null,
    "nextStatement": null,
    "colour": "#78909c",
    "tooltip": "Membungkus sekumpulan blok dengan catatan penjelasan.",
    "helpUrl": ""
  },

  // ── IF / ELSE ─────────────────────────────────────────────
  {
    "type": "controls_if_arduino",
    "message0": "if %1",
    "args0": [
      { "type": "input_value", "name": "CONDITION", "check": "Boolean" }
    ],
    "message1": "do %1",
    "args1": [
      { "type": "input_statement", "name": "DO" }
    ],
    "message2": "else %1",
    "args2": [
      { "type": "input_statement", "name": "ELSE" }
    ],
    "previousStatement": null,
    "nextStatement": null,
    "colour": 210,
    "tooltip": "If the condition is true, execute the first block of statements. Otherwise, execute the second.",
    "helpUrl": ""
  },

  // ── IF ONLY ───────────────────────────────────────────────
  {
    "type": "controls_if_only",
    "message0": "if %1",
    "args0": [
      { "type": "input_value", "name": "CONDITION", "check": "Boolean" }
    ],
    "message1": "do %1",
    "args1": [
      { "type": "input_statement", "name": "DO" }
    ],
    "previousStatement": null,
    "nextStatement": null,
    "colour": 210,
    "tooltip": "If the condition is true, execute the statements.",
    "helpUrl": ""
  },

  // ── REPEAT (FOR LOOP) ─────────────────────────────────────
  {
    "type": "controls_repeat_arduino",
    "message0": "repeat %1 times %2 do %3",
    "args0": [
      { "type": "field_number", "name": "TIMES", "value": 10, "min": 0 },
      { "type": "input_dummy" },
      { "type": "input_statement", "name": "DO" }
    ],
    "previousStatement": null,
    "nextStatement": null,
    "colour": 120,
    "tooltip": "Do some statements several times.",
    "helpUrl": ""
  },

  // ── WHILE LOOP ────────────────────────────────────────────
  {
    "type": "controls_while_arduino",
    "message0": "repeat while %1 do %2",
    "args0": [
      { "type": "input_value", "name": "CONDITION", "check": "Boolean" },
      { "type": "input_statement", "name": "DO" }
    ],
    "previousStatement": null,
    "nextStatement": null,
    "colour": 120,
    "tooltip": "While a value is true, do some statements.",
    "helpUrl": ""
  },

  // ── BREAK (FLOW CONTROL) ──────────────────────────────────
  {
    "type": "controls_break",
    "message0": "break",
    "previousStatement": null,
    "nextStatement": null,
    "colour": 120,
    "tooltip": "Keluar dari switch-case atau perulangan loop (repeat / while).",
    "helpUrl": ""
  },

  // ── MUTATOR HELPER BLOCKS FOR SWITCH CASE ─────────────────
  {
    "type": "controls_switch_container",
    "message0": "switch",
    "nextStatement": null,
    "enableContextMenu": false,
    "colour": 120,
    "tooltip": "Wadah utama switch case."
  },
  {
    "type": "controls_switch_case",
    "message0": "case",
    "previousStatement": null,
    "nextStatement": null,
    "enableContextMenu": false,
    "colour": 120,
    "tooltip": "Tambah cabang case baru."
  },
  {
    "type": "controls_switch_default",
    "message0": "default",
    "previousStatement": null,
    "enableContextMenu": false,
    "colour": 120,
    "tooltip": "Tambah cabang default terakhir."
  },

  // ── SWITCH CASE STATEMENT WITH GEAR MUTATOR ───────────────
  {
    "type": "controls_switch",
    "message0": "switch %1",
    "args0": [
      { "type": "input_value", "name": "SWITCH_VALUE" }
    ],
    "message1": "case %1",
    "args1": [
      { "type": "input_value", "name": "CASE0" }
    ],
    "message2": "do %1",
    "args2": [
      { "type": "input_statement", "name": "DO0" }
    ],
    "previousStatement": null,
    "nextStatement": null,
    "colour": 120,
    "tooltip": "Mengevaluasi nilai atau variabel dan menjalankan cabang case yang cocok (klik ikon gear untuk menambah case atau default).",
    "helpUrl": "",
    "mutator": "controls_switch_mutator"
  },

  // ── NOT (LOGIC) ───────────────────────────────────────────
  {
    "type": "logic_not",
    "message0": "not %1",
    "args0": [
      { "type": "input_value", "name": "BOOL", "check": "Boolean" }
    ],
    "output": "Boolean",
    "colour": 210,
    "tooltip": "Returns true if the input is false. Returns false if the input is true.",
    "helpUrl": ""
  },

  // ── AND / OR (LOGIC) ─────────────────────────────────────
  {
    "type": "logic_operation",
    "message0": "%1 %2 %3",
    "args0": [
      { "type": "input_value", "name": "A", "check": "Boolean" },
      {
        "type": "field_dropdown",
        "name": "OP",
        "options": [
          ["and", "&&"],
          ["or", "||"]
        ]
      },
      { "type": "input_value", "name": "B", "check": "Boolean" }
    ],
    "inputsInline": true,
    "output": "Boolean",
    "colour": 210,
    "tooltip": "Returns true if both inputs are true (and), or if at least one is true (or).",
    "helpUrl": ""
  },

  // ── MAP ───────────────────────────────────────────────────
  {
    "type": "map_value",
    "message0": "map %1 from [%2 .. %3] to [%4 .. %5]",
    "args0": [
      { "type": "input_value", "name": "VALUE", "check": "Number" },
      { "type": "field_number", "name": "FROM_LOW", "value": 0 },
      { "type": "field_number", "name": "FROM_HIGH", "value": 1023 },
      { "type": "field_number", "name": "TO_LOW", "value": 0 },
      { "type": "field_number", "name": "TO_HIGH", "value": 255 }
    ],
    "output": "Number",
    "colour": 230,
    "tooltip": "Re-maps a number from one range to another.",
    "helpUrl": ""
  },

  // ── VARIABLE DECLARE ──────────────────────────────────────
  {
    "type": "variables_declare_arduino",
    "message0": "declare %1 %2 = %3",
    "args0": [
      {
        "type": "field_dropdown",
        "name": "TYPE",
        "options": [
          [ "int", "int" ],
          [ "float", "float" ],
          [ "char", "char" ],
          [ "String", "String" ],
          [ "boolean", "bool" ],
          [ "long", "long" ],
          [ "byte", "byte" ],
          [ "double", "double" ]
        ]
      },
      { "type": "field_input", "name": "VAR_NAME", "text": "item" },
      { "type": "input_value", "name": "VALUE" }
    ],
    "previousStatement": null,
    "nextStatement": null,
    "colour": 330,
    "tooltip": "Declares an Arduino variable with a data type (int, float, char, String, boolean, long, byte) and initial value.",
    "helpUrl": ""
  },

  // ── VARIABLE SET ──────────────────────────────────────────
  {
    "type": "variables_set_arduino",
    "message0": "set %1 %2 to %3",
    "args0": [
      {
        "type": "field_dropdown",
        "name": "TYPE",
        "options": [
          [ "int", "int" ],
          [ "float", "float" ],
          [ "char", "char" ],
          [ "String", "String" ],
          [ "boolean", "bool" ],
          [ "long", "long" ],
          [ "byte", "byte" ],
          [ "double", "double" ]
        ]
      },
      { "type": "field_input", "name": "VAR_NAME", "text": "item" },
      { "type": "input_value", "name": "VALUE" }
    ],
    "previousStatement": null,
    "nextStatement": null,
    "colour": 330,
    "tooltip": "Sets this variable with the chosen data type (int, float, char, String, boolean, long, byte).",
    "helpUrl": ""
  },

  // ── MOTOR SHIELD L293D ─────────────────────────────────────
  {
    "type": "motor_driver_shield",
    "message0": "motor shield %1 direction %2 speed %3",
    "args0": [
      {
        "type": "field_dropdown",
        "name": "MOTOR_NUM",
        "options": [
          [ "M1", "1" ],
          [ "M2", "2" ],
          [ "M3", "3" ],
          [ "M4", "4" ]
        ]
      },
      {
        "type": "field_dropdown",
        "name": "COMMAND",
        "options": [
          [ "FORWARD", "FORWARD" ],
          [ "BACKWARD", "BACKWARD" ],
          [ "BRAKE", "BRAKE" ],
          [ "RELEASE", "RELEASE" ]
        ]
      },
      {
        "type": "field_number",
        "name": "SPEED",
        "value": 255,
        "min": 0,
        "max": 255
      }
    ],
    "previousStatement": null,
    "nextStatement": null,
    "colour": 20,
    "tooltip": "Control DC motor on L293D Arduino Motor Shield (M1-M4).",
    "helpUrl": ""
  },

  // ── ESP8266 & WIFI BLOCKS ─────────────────────────────────
  {
    "type": "esp8266_wifi_connect",
    "message0": "WiFi connect  SSID %1  password %2",
    "args0": [
      {
        "type": "field_input",
        "name": "SSID",
        "text": "Nama_WiFi"
      },
      {
        "type": "field_input",
        "name": "PASSWORD",
        "text": "Password_WiFi"
      }
    ],
    "previousStatement": null,
    "nextStatement": null,
    "colour": "#00979d",
    "tooltip": "Menghubungkan ESP8266 ke jaringan WiFi (menunggu hingga terhubung).",
    "helpUrl": ""
  },

  {
    "type": "esp8266_wifi_ap",
    "message0": "WiFi buat Hotspot (AP)  SSID %1  password %2",
    "args0": [
      {
        "type": "field_input",
        "name": "SSID",
        "text": "ArduiBlok-AP"
      },
      {
        "type": "field_input",
        "name": "PASSWORD",
        "text": "12345678"
      }
    ],
    "previousStatement": null,
    "nextStatement": null,
    "colour": "#00979d",
    "tooltip": "Menjalankan Access Point (Hotspot WiFi) pada ESP8266.",
    "helpUrl": ""
  },

  {
    "type": "esp8266_wifi_is_connected",
    "message0": "WiFi terhubung?",
    "output": "Boolean",
    "colour": "#00979d",
    "tooltip": "Mengembalikan nilai benar (true) jika ESP8266 sudah terhubung ke router WiFi.",
    "helpUrl": ""
  },

  {
    "type": "esp8266_wifi_local_ip",
    "message0": "WiFi IP address lokal",
    "output": "String",
    "colour": "#00979d",
    "tooltip": "Mengembalikan alamat IP lokal perangkat di jaringan WiFi (misal: 192.168.1.50).",
    "helpUrl": ""
  },

  {
    "type": "esp8266_wifi_ap_ip",
    "message0": "WiFi IP address Hotspot (AP)",
    "output": "String",
    "colour": "#00979d",
    "tooltip": "Mengembalikan alamat IP default Hotspot Access Point (biasanya: 192.168.4.1).",
    "helpUrl": ""
  },

  {
    "type": "esp8266_wifi_rssi",
    "message0": "WiFi kekuatan sinyal (RSSI dBm)",
    "output": "Number",
    "colour": "#00979d",
    "tooltip": "Mengembalikan kekuatan sinyal WiFi dalam satuan dBm (angka negatif, misal -65).",
    "helpUrl": ""
  },

  {
    "type": "esp8266_wifi_disconnect",
    "message0": "WiFi putuskan koneksi",
    "previousStatement": null,
    "nextStatement": null,
    "colour": "#00979d",
    "tooltip": "Memutuskan sambungan dari jaringan WiFi aktif.",
    "helpUrl": ""
  },

  {
    "type": "esp8266_pin",
    "message0": "pin %1",
    "args0": [
      {
        "type": "field_dropdown",
        "name": "PIN",
        "options": [
          ["D0 (GPIO16)", "D0"],
          ["D1 (GPIO5 / SCL)", "D1"],
          ["D2 (GPIO4 / SDA)", "D2"],
          ["D3 (GPIO0)", "D3"],
          ["D4 (GPIO2 / LED)", "D4"],
          ["D5 (GPIO14 / SCK)", "D5"],
          ["D6 (GPIO12 / MISO)", "D6"],
          ["D7 (GPIO13 / MOSI)", "D7"],
          ["D8 (GPIO15)", "D8"],
          ["A0 (Analog ADC)", "A0"]
        ]
      }
    ],
    "output": null,
    "colour": 60,
    "tooltip": "Pin digital / analog khusus board NodeMCU / ESP8266.",
    "helpUrl": ""
  },

  {
    "type": "esp8266_http_get",
    "message0": "HTTP GET URL %1",
    "args0": [
      {
        "type": "input_value",
        "name": "URL",
        "check": "String"
      }
    ],
    "output": "String",
    "colour": "#00838f",
    "tooltip": "Mengirim HTTP GET request ke URL (misal: API ThingSpeak / Web Server) dan mengembalikan respons teksnya.",
    "helpUrl": ""
  },

  {
    "type": "esp8266_deep_sleep",
    "message0": "deep sleep selama %1 detik",
    "args0": [
      {
        "type": "field_number",
        "name": "SECONDS",
        "value": 10,
        "min": 1
      }
    ],
    "previousStatement": null,
    "nextStatement": null,
    "colour": "#546e7a",
    "tooltip": "Membuat ESP8266 masuk ke mode tidur hemat daya (Deep Sleep). Hubungkan pin D0 (GPIO16) ke pin RST untuk auto-wake up.",
    "helpUrl": ""
  },

  {
    "type": "esp8266_restart",
    "message0": "ESP restart (reboot)",
    "previousStatement": null,
    "nextStatement": null,
    "colour": "#546e7a",
    "tooltip": "Merestart / mereset ulang modul ESP8266.",
    "helpUrl": ""
  }

]);

// ── DYNAMIC VARIABLE DROPDOWN HELPER ─────────────────────────
function getArduinoVariableOptions() {
  var options = [];
  var currentVal = (this && typeof this.getValue === 'function') ? this.getValue() : null;
  var vars = new Set();

  var ws = null;
  if (this && typeof this.getSourceBlock === 'function' && this.getSourceBlock()) {
    var block = this.getSourceBlock();
    ws = block.workspace;
    if (ws && ws.isFlyout && ws.targetWorkspace) {
      ws = ws.targetWorkspace;
    }
  }
  if (!ws && typeof Blockly !== 'undefined' && Blockly.getMainWorkspace) {
    ws = Blockly.getMainWorkspace();
  }

  if (ws && typeof ws.getAllBlocks === 'function') {
    var blocks = ws.getAllBlocks(false);
    for (var i = 0; i < blocks.length; i++) {
      var b = blocks[i];
      // Ambil nama variabel dari declare, set, dan get
      var vName = b.getFieldValue('VAR_NAME');
      if (vName && typeof vName === 'string') {
        vName = vName.trim().replace(/[^a-zA-Z0-9_]/g, '');
        if (vName && vName !== '__NEW_VAR__') {
          vars.add(vName);
        }
      }
      var vName2 = b.getFieldValue('VAR');
      if (vName2 && typeof vName2 === 'string') {
        vName2 = vName2.trim().replace(/[^a-zA-Z0-9_]/g, '');
        if (vName2 && vName2 !== '__NEW_VAR__') {
          vars.add(vName2);
        }
      }
    }
  }

  // Jika blok saat ini sudah memiliki nilai tersimpan, pastikan tetap ada dalam opsi
  if (currentVal && typeof currentVal === 'string') {
    var cleanCurrent = currentVal.trim().replace(/[^a-zA-Z0-9_]/g, '');
    if (cleanCurrent && cleanCurrent !== '__NEW_VAR__') {
      vars.add(cleanCurrent);
    }
  }

  vars.forEach(function(v) {
    options.push([v, v]);
  });

  if (options.length === 0) {
    options.push(['item', 'item']);
  }

  // Opsi cepat untuk menambah variabel baru via prompt
  options.push(['+ Buat Variabel Baru...', '__NEW_VAR__']);

  return options;
}

function handleVariableDropdownValidator(newValue) {
  if (newValue === '__NEW_VAR__') {
    var field = this;
    setTimeout(function() {
      var name = window.prompt('Masukkan nama variabel baru (hanya huruf, angka, underscore):');
      if (name) {
        name = name.trim().replace(/[^a-zA-Z0-9_]/g, '');
        if (/^[0-9]/.test(name)) {
          name = '_' + name;
        }
        if (name) {
          field.setValue(name);
        }
      }
    }, 10);
    return null; // Pertahankan nilai sebelumnya sampai user input nama baru
  }
  return undefined; // Terima nilai yang dipilih
}

function getArduinoVariableType(varName, ws) {
  if (!ws && typeof Blockly !== 'undefined' && Blockly.getMainWorkspace) {
    ws = Blockly.getMainWorkspace();
  }
  if (!ws || !varName) return 'int';

  if (ws && typeof ws.getAllBlocks === 'function') {
    var blocks = ws.getAllBlocks(false);
    for (var i = 0; i < blocks.length; i++) {
      var b = blocks[i];
      if (b.type === 'variables_declare_arduino' || b.type === 'variables_set_arduino') {
        var vName = b.getFieldValue('VAR_NAME');
        if (vName && vName.trim() === varName.trim()) {
          var type = b.getFieldValue('TYPE');
          if (type) return type;
        }
      }
    }
  }
  return 'int';
}

function getBlocklyCheckForType(arduinoType) {
  switch (arduinoType) {
    case 'int':
    case 'byte':
    case 'long':
      return ['int', 'Number'];
    case 'float':
    case 'double':
      return 'float';
    case 'char':
      return 'char';
    case 'String':
      return 'String';
    case 'bool':
    case 'boolean':
      return 'Boolean';
    default:
      return ['int', 'Number'];
  }
}

// ── VARIABLE GET (CALL / READ WITH DROPDOWN) ──────────────────
Blockly.Blocks['variables_get_arduino'] = {
  init: function() {
    this.appendDummyInput()
        .appendField(new Blockly.FieldDropdown(getArduinoVariableOptions, handleVariableDropdownValidator), 'VAR_NAME');
    this.setOutput(true, ['int', 'Number']);
    this.setColour(330);
    this.setTooltip('Memanggil nilai variabel yang dipilih dari dropdown.');
    this.setHelpUrl('');
  },
  onchange: function(e) {
    if (!this.workspace) return;
    var varName = this.getFieldValue('VAR_NAME');
    if (!varName) return;

    var ws = this.workspace;
    if (ws.isFlyout && ws.targetWorkspace) {
      ws = ws.targetWorkspace;
    }
    var type = getArduinoVariableType(varName, ws);
    var check = getBlocklyCheckForType(type);

    if (this.outputConnection) {
      this.setOutput(true, check);
      if (this.outputConnection.targetConnection) {
        if (typeof this.outputConnection.targetConnection.checkType_ === 'function') {
          if (!this.outputConnection.targetConnection.checkType_(this.outputConnection)) {
            this.outputConnection.disconnect();
          }
        }
      }
    }
  }
};

// ── VARIABLE SET (SET EXISTING VARIABLE WITH DROPDOWN) ────────
Blockly.Blocks['variables_set_simple'] = {
  init: function() {
    this.appendValueInput('VALUE')
        .appendField('set')
        .appendField(new Blockly.FieldDropdown(getArduinoVariableOptions, handleVariableDropdownValidator), 'VAR_NAME')
        .appendField('to');
    this.setPreviousStatement(true, null);
    this.setNextStatement(true, null);
    this.setColour(330);
    this.setTooltip('Mengubah nilai variabel yang dipilih dari dropdown.');
    this.setHelpUrl('');
  }
};

// ── MUTATOR LABELS (CONTROLS_IF, TEXT_JOIN & SWITCH) ──────────
if (typeof Blockly !== 'undefined' && Blockly.Msg) {
  Blockly.Msg['TEXT_JOIN_TITLE_CREATEWITH'] = 'join';
  Blockly.Msg['TEXT_JOIN_TOOLTIP'] = 'Menggabungkan beberapa teks atau variabel (klik gigi/gear untuk menambah slot).';
  Blockly.Msg['CONTROLS_IF_MSG_IF'] = 'if';
  Blockly.Msg['CONTROLS_IF_MSG_ELSEIF'] = 'else if';
  Blockly.Msg['CONTROLS_IF_MSG_ELSE'] = 'else';
  Blockly.Msg['CONTROLS_IF_IF_TOOLTIP'] = 'Tambah atau atur ulang cabang if.';
  Blockly.Msg['CONTROLS_IF_ELSEIF_TOOLTIP'] = 'Tambah cabang else-if.';
  Blockly.Msg['CONTROLS_IF_ELSE_TOOLTIP'] = 'Tambah cabang else terakhir.';
  Blockly.Msg['CONTROLS_SWITCH_TOOLTIP'] = 'Mengevaluasi nilai atau variabel dan menjalankan cabang case yang cocok.';
}

// ── REGISTER SWITCH CASE MUTATOR EXTENSION ────────────────────
if (typeof Blockly !== 'undefined' && Blockly.Extensions && typeof Blockly.Extensions.registerMutator === 'function') {
  if (Blockly.Extensions.isRegistered('controls_switch_mutator')) {
    Blockly.Extensions.unregister('controls_switch_mutator');
  }

  Blockly.Extensions.registerMutator(
    'controls_switch_mutator',
    {
      caseCount_: 1,
      defaultCount_: 0,

      mutationToDom: function() {
        if (this.caseCount_ <= 1 && !this.defaultCount_) {
          return null;
        }
        var container = Blockly.utils.xml.createElement('mutation');
        if (this.caseCount_ > 1) {
          container.setAttribute('cases', String(this.caseCount_));
        }
        if (this.defaultCount_) {
          container.setAttribute('default', '1');
        }
        return container;
      },

      domToMutation: function(xmlElement) {
        this.caseCount_ = parseInt(xmlElement.getAttribute('cases'), 10) || 1;
        this.defaultCount_ = parseInt(xmlElement.getAttribute('default'), 10) || 0;
        this.rebuildShape_();
      },

      saveExtraState: function() {
        if (this.caseCount_ <= 1 && !this.defaultCount_) {
          return null;
        }
        var state = Object.create(null);
        if (this.caseCount_ > 1) {
          state.caseCount = this.caseCount_;
        }
        if (this.defaultCount_) {
          state.hasDefault = true;
        }
        return state;
      },

      loadExtraState: function(state) {
        this.caseCount_ = state.caseCount || 1;
        this.defaultCount_ = state.hasDefault ? 1 : 0;
        this.updateShape_();
      },

      decompose: function(workspace) {
        var containerBlock = workspace.newBlock('controls_switch_container');
        containerBlock.initSvg();
        var connection = containerBlock.nextConnection;
        for (var i = 1; i <= this.caseCount_; i++) {
          var caseBlock = workspace.newBlock('controls_switch_case');
          caseBlock.initSvg();
          connection.connect(caseBlock.previousConnection);
          connection = caseBlock.nextConnection;
        }
        if (this.defaultCount_) {
          var defaultBlock = workspace.newBlock('controls_switch_default');
          defaultBlock.initSvg();
          connection.connect(defaultBlock.previousConnection);
        }
        return containerBlock;
      },

      compose: function(containerBlock) {
        var clauseBlock = containerBlock.nextConnection ? containerBlock.nextConnection.targetBlock() : null;
        this.caseCount_ = 0;
        this.defaultCount_ = 0;
        var valueConnections = [];
        var statementConnections = [];
        var defaultConnection = null;

        while (clauseBlock) {
          if (!clauseBlock.isInsertionMarker()) {
            switch (clauseBlock.type) {
              case 'controls_switch_case':
                this.caseCount_++;
                valueConnections.push(clauseBlock.valueConnection_);
                statementConnections.push(clauseBlock.statementConnection_);
                break;
              case 'controls_switch_default':
                this.defaultCount_++;
                defaultConnection = clauseBlock.statementConnection_;
                break;
              default:
                throw TypeError('Unknown block type: ' + clauseBlock.type);
            }
          }
          clauseBlock = clauseBlock.getNextBlock();
        }
        if (this.caseCount_ === 0) {
          this.caseCount_ = 1;
        }
        this.updateShape_();
        this.reconnectChildBlocks_(valueConnections, statementConnections, defaultConnection);
      },

      saveConnections: function(containerBlock) {
        var clauseBlock = containerBlock.nextConnection ? containerBlock.nextConnection.targetBlock() : null;
        var i = 0;
        while (clauseBlock) {
          if (!clauseBlock.isInsertionMarker()) {
            switch (clauseBlock.type) {
              case 'controls_switch_case':
                var cInput = this.getInput('CASE' + i);
                var dInput = this.getInput('DO' + i);
                clauseBlock.valueConnection_ = cInput && cInput.connection && cInput.connection.targetConnection;
                clauseBlock.statementConnection_ = dInput && dInput.connection && dInput.connection.targetConnection;
                i++;
                break;
              case 'controls_switch_default':
                var defInput = this.getInput('DEFAULT');
                clauseBlock.statementConnection_ = defInput && defInput.connection && defInput.connection.targetConnection;
                break;
              default:
                throw TypeError('Unknown block type: ' + clauseBlock.type);
            }
          }
          clauseBlock = clauseBlock.getNextBlock();
        }
      },

      rebuildShape_: function() {
        var valueConnections = [];
        var statementConnections = [];
        var defaultConnection = null;
        if (this.getInput('DEFAULT')) {
          defaultConnection = this.getInput('DEFAULT').connection && this.getInput('DEFAULT').connection.targetConnection;
        }
        for (var i = 0; this.getInput('CASE' + i); i++) {
          var cInput = this.getInput('CASE' + i);
          var dInput = this.getInput('DO' + i);
          valueConnections.push(cInput && cInput.connection && cInput.connection.targetConnection);
          statementConnections.push(dInput && dInput.connection && dInput.connection.targetConnection);
        }
        this.updateShape_();
        this.reconnectChildBlocks_(valueConnections, statementConnections, defaultConnection);
      },

      updateShape_: function() {
        if (this.getInput('DEFAULT')) {
          this.removeInput('DEFAULT');
        }
        var i = this.caseCount_;
        while (this.getInput('CASE' + i)) {
          this.removeInput('CASE' + i);
          this.removeInput('DO' + i);
          i++;
        }
        for (var j = 0; j < this.caseCount_; j++) {
          if (!this.getInput('CASE' + j)) {
            this.appendValueInput('CASE' + j).appendField('case');
            this.appendStatementInput('DO' + j).appendField('do');
          }
        }
        if (this.defaultCount_) {
          this.appendStatementInput('DEFAULT').appendField('default');
        }
      },

      reconnectChildBlocks_: function(valueConnections, statementConnections, defaultConnection) {
        for (var i = 0; i < this.caseCount_; i++) {
          if (valueConnections[i]) {
            var cInput = this.getInput('CASE' + i);
            if (cInput && cInput.connection) {
              cInput.connection.connect(valueConnections[i]);
            }
          }
          if (statementConnections[i]) {
            var dInput = this.getInput('DO' + i);
            if (dInput && dInput.connection) {
              dInput.connection.connect(statementConnections[i]);
            }
          }
        }
        if (this.defaultCount_ && defaultConnection) {
          var defInput = this.getInput('DEFAULT');
          if (defInput && defInput.connection) {
            defInput.connection.connect(defaultConnection);
          }
        }
      }
    },
    undefined,
    ['controls_switch_case', 'controls_switch_default']
  );
}

// ── LINE FOLLOWER BLOCKS ───────────────────────────────────
Blockly.defineBlocksWithJsonArray([
  {
    "type": "lf_setup_pins",
    "message0": "Line Follower setup driver %1 sensor mode %2 pins %3",
    "args0": [
      {
        "type": "field_dropdown",
        "name": "DRIVER",
        "options": [
          ["L298N (EN + IN1/IN2)", "L298N"],
          ["TB6612 (PWM + IN1/IN2)", "TB6612"],
          ["DRV8833 (2 PWM/motor)", "DRV8833"],
          ["PWM + DIR", "PWM_DIR"]
        ]
      },
      {
        "type": "field_dropdown",
        "name": "SENSOR_MODE",
        "options": [
          ["Analog (0-1023)", "analog"],
          ["Digital (0/1)", "digital"]
        ]
      },
      { "type": "field_input", "name": "SENSOR_PINS", "text": "A0,A1,A2,A3,A4" }
    ],
    "message1": "Motor Kiri PWM/EN %1 IN1/DIR %2 IN2 %3 | Kanan PWM/EN %4 IN1/DIR %5 IN2 %6",
    "args1": [
      { "type": "field_number", "name": "L_PWM", "value": 5, "min": 0, "max": 13 },
      { "type": "field_number", "name": "L_IN1", "value": 7, "min": 0, "max": 13 },
      { "type": "field_number", "name": "L_IN2", "value": 8, "min": 0, "max": 13 },
      { "type": "field_number", "name": "R_PWM", "value": 6, "min": 0, "max": 13 },
      { "type": "field_number", "name": "R_IN1", "value": 9, "min": 0, "max": 13 },
      { "type": "field_number", "name": "R_IN2", "value": 10, "min": 0, "max": 13 }
    ],
    "previousStatement": null,
    "nextStatement": null,
    "colour": 290,
    "tooltip": "Konfigurasi driver motor dan pin sensor Line Follower. Generator akan menyisipkan metadata @ARDUIBLOK_ROBOT untuk simulator.",
    "helpUrl": ""
  },
  {
    "type": "lf_read_sensor",
    "message0": "baca sensor garis ke- %1",
    "args0": [
      { "type": "input_value", "name": "INDEX", "check": ["int", "Number"] }
    ],
    "inputsInline": true,
    "output": "Number",
    "colour": 290,
    "tooltip": "Membaca nilai sensor garis berdasarkan indeks (0 sampai jumlah sensor - 1).",
    "helpUrl": ""
  },
  {
    "type": "lf_read_line_position",
    "message0": "posisi garis (error berbobot, tengah = 0)",
    "output": "Number",
    "colour": 290,
    "tooltip": "Menghitung posisi garis (-2000 kiri .. 0 tengah .. +2000 kanan) dari larik sensor untuk kontrol PID.",
    "helpUrl": ""
  },
  {
    "type": "lf_set_motors",
    "message0": "atur kecepatan motor Kiri %1 Kanan %2 (-255..255)",
    "args0": [
      { "type": "input_value", "name": "LEFT_SPEED", "check": ["int", "Number"] },
      { "type": "input_value", "name": "RIGHT_SPEED", "check": ["int", "Number"] }
    ],
    "inputsInline": true,
    "previousStatement": null,
    "nextStatement": null,
    "colour": 290,
    "tooltip": "Menggerakkan motor kiri dan kanan (-255 mundur penuh .. 0 berhenti .. 255 maju penuh).",
    "helpUrl": ""
  },
  {
    "type": "lf_ir_object_detected",
    "message0": "objek terdeteksi di IR depan pin %1 (aktif %2)",
    "args0": [
      { "type": "field_number", "name": "IR_PIN", "value": 19, "min": 0, "max": 19 },
      {
        "type": "field_dropdown",
        "name": "ACTIVE_LEVEL",
        "options": [
          ["LOW (FC-51)", "LOW"],
          ["HIGH", "HIGH"]
        ]
      }
    ],
    "output": "Boolean",
    "colour": 290,
    "tooltip": "Mengembalikan true jika sensor IR depan mendeteksi objek Box.",
    "helpUrl": ""
  },
  {
    "type": "lf_gripper_servo",
    "message0": "capit servo pin %1 ke sudut %2°",
    "args0": [
      { "type": "field_number", "name": "SERVO_PIN", "value": 9, "min": 2, "max": 13 },
      { "type": "field_number", "name": "ANGLE", "value": 90, "min": 0, "max": 180 }
    ],
    "inputsInline": true,
    "previousStatement": null,
    "nextStatement": null,
    "colour": 290,
    "tooltip": "Menggerakkan servo capit (mis. 0° untuk buka, 90°-120° untuk mencapit Box).",
    "helpUrl": ""
  }
]);


