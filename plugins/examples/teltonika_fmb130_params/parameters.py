"""
Example Parameter Model Pack Plugin for Teltonika FMB130.
Demonstrates how a plugin can add parameter schemas for a new device model
to an existing core protocol without replacing its protocol decoder.
"""
from protocols.parameters import ParameterModelPack
from protocols.teltonika_params import FMC920_PARAMETERS


class TeltonikaFMB130ParameterPack(ParameterModelPack):
    PROTOCOL = "teltonika"
    MODELS = [
        {
            "id": "fmb130",
            "label": "Teltonika FMB130",
            "description": "Advanced GSM/GNSS/BLE tracker with DOUT1/DOUT2, DIN1-3, AIN1-2 & 1-Wire",
        }
    ]
    SCHEMAS = {
        "fmb130": [
            *FMC920_PARAMETERS,
            {
                "id": "50000",
                "category": "I/O & Digital Outputs",
                "label": "DOUT2 Control",
                "type": "enum",
                "options": [
                    {"value": "0", "label": "0 - Disable"},
                    {"value": "1", "label": "1 - Enable"},
                ],
                "description": "Digital Output 2 control mode (FMB130).",
            },
        ]
    }
