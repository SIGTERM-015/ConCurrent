-- The phone of the owner that has the hub on its USB cable, and the number of the shocker in that hub. While a device has
-- such a key, everything for it goes through that phone and nothing through its provider. There is one at most.
ALTER TABLE device_keys ADD COLUMN cable INTEGER;
CREATE UNIQUE INDEX device_keys_cable ON device_keys(deviceId) WHERE cable IS NOT NULL;
